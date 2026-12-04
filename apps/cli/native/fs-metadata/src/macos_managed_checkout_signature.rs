//! Check the suspended process's Apple signature before fixed Git code can execute.
use std::ffi::{c_void, CStr};
use std::ptr;

use super::{refused, Result};

type Cf = *const c_void;

#[link(name = "CoreFoundation", kind = "framework")]
extern "C" {
    fn CFNumberCreate(allocator: Cf, kind: libc::c_long, value: Cf) -> Cf;
    fn CFStringCreateWithCString(allocator: Cf, text: *const libc::c_char, encoding: u32) -> Cf;
    fn CFURLCreateFromFileSystemRepresentation(
        allocator: Cf,
        bytes: *const u8,
        length: libc::c_long,
        directory: u8,
    ) -> Cf;
    fn CFDictionaryCreate(
        allocator: Cf,
        keys: *const Cf,
        values: *const Cf,
        count: libc::c_long,
        key_callbacks: Cf,
        value_callbacks: Cf,
    ) -> Cf;
    fn CFDictionaryGetValue(dictionary: Cf, key: Cf) -> Cf;
    fn CFEqual(left: Cf, right: Cf) -> u8;
    fn CFRelease(value: Cf);
}

#[link(name = "Security", kind = "framework")]
extern "C" {
    static kSecGuestAttributePid: Cf;
    static kSecCodeInfoUnique: Cf;
    fn SecCodeCopyGuestWithAttributes(host: Cf, attributes: Cf, flags: u32, code: *mut Cf) -> i32;
    fn SecRequirementCreateWithString(text: Cf, flags: u32, requirement: *mut Cf) -> i32;
    fn SecStaticCodeCreateWithPath(path: Cf, flags: u32, code: *mut Cf) -> i32;
    fn SecCodeCheckValidity(code: Cf, flags: u32, requirement: Cf) -> i32;
    fn SecCodeCopySigningInformation(code: Cf, flags: u32, information: *mut Cf) -> i32;
}

struct Owned(Cf);

impl Owned {
    fn created(value: Cf) -> Result<Self> {
        if value.is_null() {
            return Err(refused());
        }
        Ok(Self(value))
    }

    fn returned(create: impl FnOnce(*mut Cf) -> i32) -> Result<Self> {
        let mut value = ptr::null();
        let result = create(&mut value);
        let value = Self::created(value)?;
        if result != 0 {
            return Err(refused());
        }
        Ok(value)
    }
}

impl Drop for Owned {
    fn drop(&mut self) {
        unsafe { CFRelease(self.0) };
    }
}

pub(in super::super) struct SigningIdentity {
    file: Owned,
}

impl SigningIdentity {
    pub(in super::super) fn read(executable: &CStr) -> Result<Self> {
        let path = executable.to_bytes();
        let url = Owned::created(unsafe {
            CFURLCreateFromFileSystemRepresentation(
                ptr::null(),
                path.as_ptr(),
                path.len() as libc::c_long,
                0,
            )
        })?;
        let static_code =
            Owned::returned(|output| unsafe { SecStaticCodeCreateWithPath(url.0, 0, output) })?;
        let file = Owned::returned(|output| unsafe {
            SecCodeCopySigningInformation(static_code.0, 0, output)
        })?;
        if unsafe { CFDictionaryGetValue(file.0, kSecCodeInfoUnique) }.is_null() {
            return Err(refused());
        }
        Ok(Self { file })
    }

    pub(super) fn verify(&self, pid: libc::pid_t, executable: &CStr) -> Result<()> {
        let mut reported = [0u8; libc::PROC_PIDPATHINFO_MAXSIZE as usize];
        let length =
            unsafe { libc::proc_pidpath(pid, reported.as_mut_ptr().cast(), reported.len() as u32) };
        if length <= 0
            || CStr::from_bytes_until_nul(&reported).map_err(|_| refused())? != executable
        {
            return Err(refused());
        }

        const CF_NUMBER_SINT32: libc::c_long = 3;
        const CF_STRING_UTF8: u32 = 0x0800_0100;
        let number = Owned::created(unsafe {
            CFNumberCreate(
                ptr::null(),
                CF_NUMBER_SINT32,
                (&pid as *const libc::pid_t).cast(),
            )
        })?;
        // The constant key and owned number both outlive this single-entry dictionary.
        let attributes = Owned::created(unsafe {
            CFDictionaryCreate(
                ptr::null(),
                &kSecGuestAttributePid,
                &number.0,
                1,
                ptr::null(),
                ptr::null(),
            )
        })?;
        let guest = Owned::returned(|output| unsafe {
            SecCodeCopyGuestWithAttributes(ptr::null(), attributes.0, 0, output)
        })?;
        let predicate = Owned::created(unsafe {
            CFStringCreateWithCString(
                ptr::null(),
                c"anchor apple and identifier \"com.apple.git\"".as_ptr(),
                CF_STRING_UTF8,
            )
        })?;
        let requirement = Owned::returned(|output| unsafe {
            SecRequirementCreateWithString(predicate.0, 0, output)
        })?;
        if unsafe { SecCodeCheckValidity(guest.0, 0, requirement.0) } != 0 {
            return Err(refused());
        }

        let kernel =
            Owned::returned(|output| unsafe { SecCodeCopySigningInformation(guest.0, 0, output) })?;
        let file_hash = unsafe { CFDictionaryGetValue(self.file.0, kSecCodeInfoUnique) };
        let guest_hash = unsafe { CFDictionaryGetValue(kernel.0, kSecCodeInfoUnique) };
        if file_hash.is_null()
            || guest_hash.is_null()
            || unsafe { CFEqual(file_hash, guest_hash) } == 0
        {
            return Err(refused());
        }
        Ok(())
    }
}
