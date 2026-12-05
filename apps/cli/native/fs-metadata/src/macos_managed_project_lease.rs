//! Exclusive custody of a private operator project directory, on its held descriptor.
use std::sync::{MutexGuard, TryLockError};

use super::*;

pub struct ProjectLeaseHandle(Arc<Mutex<Option<ProjectLease>>>);

impl ProjectLeaseHandle {
    pub(super) fn verified_directory(&self, deadline: Instant) -> Result<File> {
        let mut holder = acquire(&self.0, deadline)?;
        let lease = holder.as_mut().ok_or_else(refused)?;
        lease.valid = lease.valid
            && verify_private_route(&lease.graph, lease.project, deadline)
                .is_ok_and(|provenance| provenance == lease.provenance);
        if !lease.valid {
            return Err(refused());
        }
        lease.graph.dirs[lease.project]
            .file
            .try_clone()
            .map_err(|_| refused())
    }
}

fn acquire(
    lease: &Mutex<Option<ProjectLease>>,
    deadline: Instant,
) -> Result<MutexGuard<'_, Option<ProjectLease>>> {
    loop {
        check_deadline(deadline)?;
        match lease.try_lock() {
            Ok(guard) => return Ok(guard),
            Err(TryLockError::WouldBlock) => std::thread::sleep(Duration::from_millis(1)),
            Err(TryLockError::Poisoned(_)) => return Err(refused()),
        }
    }
}

impl Clone for ProjectLeaseHandle {
    fn clone(&self) -> Self {
        Self(Arc::clone(&self.0))
    }
}

struct ProjectLease {
    graph: Graph,
    project: usize,
    provenance: Option<Vec<u8>>,
    valid: bool,
}

pub(super) fn verify_private_route(
    graph: &Graph,
    project: usize,
    deadline: Instant,
) -> Result<Option<Vec<u8>>> {
    let user = unsafe { libc::geteuid() };
    for (index, directory) in graph.dirs.iter().enumerate() {
        check_deadline(deadline)?;
        let owner = directory.binding.uid;
        let permissions = directory.binding.mode;
        let system_sticky = owner == 0 && permissions & 0o1000 != 0 && index != project;
        if directory.filesystem.kind != b"apfs"
            || directory.filesystem.flags & libc::MNT_IGNORE_OWNERSHIP as u32 != 0
            || (owner != user && owner != 0)
            || (permissions & 0o022 != 0 && !system_sticky)
        {
            return Err(refused());
        }
        if owner == user && !system_sticky {
            crate::macos::verify_permission_state(&directory.file).map_err(|_| refused())?;
        } else if crate::macos::capture_acl(directory.file.as_raw_fd())
            .map_err(|_| refused())?
            .is_some()
        {
            return Err(refused());
        }
    }
    let directory = &graph.dirs[project];
    if directory.binding.uid != user || directory.binding.mode & 0o7777 != 0o700 {
        return Err(refused());
    }
    let provenance = private_metadata(&directory.file)?;
    graph.recheck(deadline)?;
    check_deadline(deadline)?;
    Ok(provenance)
}

pub struct OpenProjectLease {
    directory: String,
    expected_identity: Option<String>,
    deadline: Instant,
}

impl Task for OpenProjectLease {
    type Output = ProjectLeaseHandle;
    type JsValue = External<ProjectLeaseHandle>;

    fn compute(&mut self) -> Result<Self::Output> {
        check_deadline(self.deadline)?;
        let path = path_parts(&self.directory, true)?;
        let mut graph = Graph::new()?;
        let project = graph.open_path(0, &path, self.deadline)?;
        if self
            .expected_identity
            .as_deref()
            .is_some_and(|expected| !matches_identity(graph.dirs[project].binding, expected))
        {
            return Err(refused());
        }
        let provenance = verify_private_route(&graph, project, self.deadline)?;
        crate::stage_index::lock(&graph.dirs[project].file).map_err(|_| refused())?;
        if verify_private_route(&graph, project, self.deadline)? != provenance {
            return Err(refused());
        }
        Ok(ProjectLeaseHandle(Arc::new(Mutex::new(Some(
            ProjectLease {
                graph,
                project,
                provenance,
                valid: true,
            },
        )))))
    }

    fn resolve(&mut self, _env: Env, output: Self::Output) -> Result<Self::JsValue> {
        Ok(External::new(output))
    }
}

#[napi]
pub fn claim_macos_project_directory(
    directory: String,
    expected_identity: Option<String>,
) -> AsyncTask<OpenProjectLease> {
    AsyncTask::new(OpenProjectLease {
        directory,
        expected_identity,
        deadline: Instant::now() + MAX_WORK_TIME,
    })
}

pub struct RecheckProjectLease {
    lease: Arc<Mutex<Option<ProjectLease>>>,
    deadline: Instant,
}

impl Task for RecheckProjectLease {
    type Output = bool;
    type JsValue = bool;

    fn compute(&mut self) -> Result<Self::Output> {
        let mut holder = acquire(&self.lease, self.deadline)?;
        let Some(lease) = holder.as_mut() else {
            return Ok(false);
        };
        if lease.valid {
            lease.valid = verify_private_route(&lease.graph, lease.project, self.deadline)
                .is_ok_and(|provenance| provenance == lease.provenance);
        }
        Ok(lease.valid)
    }

    fn resolve(&mut self, _env: Env, valid: Self::Output) -> Result<Self::JsValue> {
        Ok(valid)
    }
}

#[napi]
pub fn recheck_macos_project_directory(
    handle: External<ProjectLeaseHandle>,
) -> AsyncTask<RecheckProjectLease> {
    AsyncTask::new(RecheckProjectLease {
        lease: Arc::clone(&handle.0),
        deadline: Instant::now() + MAX_WORK_TIME,
    })
}

#[napi]
pub fn release_macos_project_directory(handle: External<ProjectLeaseHandle>) -> bool {
    match handle.0.try_lock() {
        Ok(mut lease) => {
            lease.take();
            true
        }
        Err(_) => false,
    }
}
