//! Passwords kept in the Windows Credential Manager, never in the database.
use book_domain::errors::AppError;
use windows_sys::Win32::Foundation::{GetLastError, ERROR_NOT_FOUND};
use windows_sys::Win32::Security::Credentials::{CredDeleteW, CredFree, CredReadW, CredWriteW, CREDENTIALW, CRED_PERSIST_LOCAL_MACHINE, CRED_TYPE_GENERIC};

fn wide(value: &str) -> Vec<u16> {
    value.encode_utf16().chain(std::iter::once(0)).collect()
}

fn target(key: &str) -> Vec<u16> {
    wide(&format!("VTBookLibrary:{key}"))
}

fn failed(action: &str) -> AppError {
    let code = unsafe { GetLastError() };
    AppError::Security(format!("Windows Credential Manager could not {action} the password (error {code})"))
}

pub fn save(key: &str, username: &str, password: &str) -> Result<(), AppError> {
    let mut target = target(key);
    let mut username = wide(username);
    let mut blob = password.as_bytes().to_vec();
    if blob.len() > 2048 {
        return Err(AppError::Validation("Password is too long".into()));
    }
    let mut credential: CREDENTIALW = unsafe { std::mem::zeroed() };
    credential.Type = CRED_TYPE_GENERIC;
    credential.TargetName = target.as_mut_ptr();
    credential.UserName = username.as_mut_ptr();
    credential.CredentialBlob = blob.as_mut_ptr();
    credential.CredentialBlobSize = blob.len() as u32;
    credential.Persist = CRED_PERSIST_LOCAL_MACHINE;
    if unsafe { CredWriteW(&credential, 0) } == 0 {
        return Err(failed("save"));
    }
    Ok(())
}

pub fn load(key: &str) -> Result<Option<(String, String)>, AppError> {
    let target = target(key);
    let mut pointer: *mut CREDENTIALW = std::ptr::null_mut();
    if unsafe { CredReadW(target.as_ptr(), CRED_TYPE_GENERIC, 0, &mut pointer) } == 0 {
        return match unsafe { GetLastError() } {
            ERROR_NOT_FOUND => Ok(None),
            _ => Err(failed("read")),
        };
    }
    // SAFETY: CredReadW succeeded, so the pointer and its buffers are valid until CredFree.
    let result = unsafe {
        let credential = &*pointer;
        let mut length = 0;
        while !credential.UserName.is_null() && *credential.UserName.add(length) != 0 {
            length += 1;
        }
        let username = if length == 0 { String::new() } else { String::from_utf16_lossy(std::slice::from_raw_parts(credential.UserName, length)) };
        let password = if credential.CredentialBlobSize == 0 {
            String::new()
        } else {
            String::from_utf8_lossy(std::slice::from_raw_parts(credential.CredentialBlob, credential.CredentialBlobSize as usize)).into_owned()
        };
        CredFree(pointer as *const _);
        (username, password)
    };
    Ok(Some(result))
}

pub fn delete(key: &str) -> Result<(), AppError> {
    let target = target(key);
    if unsafe { CredDeleteW(target.as_ptr(), CRED_TYPE_GENERIC, 0) } == 0 && unsafe { GetLastError() } != ERROR_NOT_FOUND {
        return Err(failed("remove"));
    }
    Ok(())
}
