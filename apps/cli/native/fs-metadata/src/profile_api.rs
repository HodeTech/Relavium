//! Internal OS profile interface. No profile is enabled by this declaration.
use std::ffi::OsStr;
use std::fs::File;
use std::path::Path;

#[derive(Clone, Copy)]
pub(crate) enum WriteOperation {
    Replace,
    Append,
}

/// Closed host-only failure vocabulary; no native error or metadata is returned.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum NativeFailure {
    Unsupported,
    AccessDenied,
    Changed,
    Cancelled,
    PossiblyPublished,
    /// Pre-publication cleanup could not prove its owned empty artifact removed.
    CleanupUncertain,
    LegacyRecoveryRequired,
    /// Original failure together with the outcome of owned-artifact cleanup.
    CleanupFacts {
        primary: NativePrimary,
        uncertain: bool,
    },
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum NativePrimary {
    None,
    Unsupported,
    AccessDenied,
    Changed,
    Cancelled,
    PossiblyPublished,
    LegacyRecoveryRequired,
    Unknown,
}

impl NativeFailure {
    pub(crate) fn cleanup_uncertain(self) -> bool {
        matches!(
            self,
            Self::CleanupUncertain
                | Self::CleanupFacts {
                    uncertain: true,
                    ..
                }
        )
    }
    pub(crate) fn with_cleanup(self, uncertain: bool) -> Self {
        let primary = match self {
            Self::Unsupported => NativePrimary::Unsupported,
            Self::AccessDenied => NativePrimary::AccessDenied,
            Self::Changed => NativePrimary::Changed,
            Self::Cancelled => NativePrimary::Cancelled,
            Self::PossiblyPublished => NativePrimary::PossiblyPublished,
            Self::LegacyRecoveryRequired => NativePrimary::LegacyRecoveryRequired,
            Self::CleanupUncertain => {
                return Self::CleanupFacts {
                    primary: NativePrimary::Unknown,
                    uncertain: true,
                }
            }
            Self::CleanupFacts {
                primary,
                uncertain: prior,
            } => {
                return Self::CleanupFacts {
                    primary,
                    uncertain: prior || uncertain,
                }
            }
        };
        Self::CleanupFacts { primary, uncertain }
    }
}

/// Native full identity and separately proven Node-visible identity, host-private.
#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) struct NativeIdentity {
    pub(crate) volume: u64,
    pub(crate) object: u128,
    pub(crate) node_dev: u64,
    pub(crate) node_ino: u64,
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) struct UndoCreationProfile {
    pub(crate) uid: u32,
    pub(crate) gid: u32,
    pub(crate) mode: u32,
}

/// Methods run inside the common component's owned task, never as model capabilities.
/// Publication may only return success when the configured primitive meets atomicity;
/// documented incompatible partial-failure behavior cannot be enabled as uncertainty.
pub(crate) trait Profile {
    type ExistingSnapshot: Send;
    type ParentSnapshot: Send;
    type NewFileSnapshot: Send;

    fn plain_undo_file(_file: &File) -> Result<Option<UndoCreationProfile>, NativeFailure> {
        Ok(None)
    }
    fn plain_undo_creation(
        _parent: &File,
        _mask: Option<u32>,
    ) -> Result<Option<UndoCreationProfile>, NativeFailure> {
        Ok(None)
    }

    fn operation_context() -> Result<Vec<u8>, NativeFailure> {
        Ok(Vec::new())
    }
    fn identity(file: &File) -> Result<NativeIdentity, NativeFailure>;
    fn owner_identity() -> Result<String, NativeFailure>;
    fn open_parent(path: &Path) -> Result<File, NativeFailure>;
    fn capture_existing(
        source: &File,
        path: &Path,
        operation: WriteOperation,
    ) -> Result<Self::ExistingSnapshot, NativeFailure>;
    fn recheck_existing(
        snapshot: &Self::ExistingSnapshot,
        source: &File,
        path: &Path,
        operation: WriteOperation,
    ) -> Result<(), NativeFailure>;
    /// One admitted source handoff; profiles without a refresh retain their strict pair.
    fn admit_existing(
        snapshot: &Self::ExistingSnapshot,
        source: &File,
        path: &Path,
        operation: WriteOperation,
        _expected: &[u8],
    ) -> Result<Option<(File, Self::ExistingSnapshot)>, NativeFailure> {
        Self::recheck_existing(snapshot, source, path, operation)?;
        Ok(None)
    }
    fn apply_and_verify_existing(
        snapshot: &Self::ExistingSnapshot,
        source: &File,
        stage: &File,
        stage_path: &Path,
    ) -> Result<(), NativeFailure>;
    fn verify_existing_stage(
        snapshot: &Self::ExistingSnapshot,
        stage: &File,
        stage_path: &Path,
    ) -> Result<(), NativeFailure>;
    fn create_private_directory(path: &Path) -> Result<File, NativeFailure> {
        Self::create_private_directory_owned(path, &mut |_| Ok(()))
    }
    fn create_private_directory_owned(
        path: &Path,
        adopt: &mut dyn FnMut(&File) -> Result<(), NativeFailure>,
    ) -> Result<File, NativeFailure>;
    fn verify_private_directory(path: &Path, directory: &File) -> Result<(), NativeFailure>;
    fn create_private_file(parent: &File, name: &OsStr) -> Result<File, NativeFailure> {
        Self::create_private_file_owned(parent, name, &mut |_| Ok(()))
    }
    fn create_private_file_owned(
        parent: &File,
        name: &OsStr,
        adopt: &mut dyn FnMut(&File) -> Result<(), NativeFailure>,
    ) -> Result<File, NativeFailure>;
    fn verify_private_file(file: &File) -> Result<(), NativeFailure>;
    /// Cleanup evidence only: regular, single-link, operator-owned; no private-mode claim.
    fn verify_owned_file(file: &File) -> Result<(), NativeFailure>;
    fn capture_parent(
        parent: &File,
        host_mask: Option<u32>,
    ) -> Result<Self::ParentSnapshot, NativeFailure>;
    fn recheck_parent(
        snapshot: &Self::ParentSnapshot,
        parent: &File,
        host_mask: Option<u32>,
    ) -> Result<(), NativeFailure>;

    /// Create empty with actual-parent OS inheritance, then move the same inode
    /// into the already private stage. This hook must not write payload bytes.
    fn create_inherited_empty(
        parent: &File,
        snapshot: &Self::ParentSnapshot,
        host_mask: Option<u32>,
        private_stage: &File,
        temporary_name: &OsStr,
        stage_name: &OsStr,
        adopt: &mut dyn FnMut(&File) -> Result<(), NativeFailure>,
    ) -> Result<File, NativeFailure>;
    fn capture_inherited_stage(
        parent: &Self::ParentSnapshot,
        stage: &File,
        stage_path: &Path,
    ) -> Result<Self::NewFileSnapshot, NativeFailure>;
    fn verify_inherited_stage(
        snapshot: &Self::NewFileSnapshot,
        stage: &File,
        stage_path: &Path,
    ) -> Result<(), NativeFailure>;

    fn publish_existing(
        stage: &File,
        stage_parent: &File,
        stage_name: &OsStr,
        parent: &File,
        target: &OsStr,
    ) -> Result<(), NativeFailure>;
    fn publish_new(
        stage: &File,
        stage_parent: &File,
        stage_name: &OsStr,
        parent: &File,
        target: &OsStr,
    ) -> Result<(), NativeFailure>;
    #[cfg(not(target_os = "macos"))]
    fn verify_published_private(
        payload: &File,
        parent: &File,
        target: &OsStr,
    ) -> Result<(), NativeFailure>;
}
