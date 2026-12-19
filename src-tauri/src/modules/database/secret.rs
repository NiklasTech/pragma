//! Database passwords in the system keychain, by connection id. They never go back to the window.

use super::check_id;

const SERVICE_NAME: &str = "pragma-database";
const MAX_PASSWORD_BYTES: usize = 4 * 1024;

fn entry(connection_id: &str) -> Result<keyring::Entry, String> {
    check_id(connection_id)?;
    keyring::Entry::new(SERVICE_NAME, connection_id)
        .map_err(|error| format!("The keychain is not available: {error}"))
}

pub fn password(connection_id: &str) -> Result<Option<String>, String> {
    match entry(connection_id)?.get_password() {
        Ok(password) => Ok(Some(password)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(error) => Err(format!("Could not read the password: {error}")),
    }
}

/// Saves the password, or removes it when there is none.
pub fn set_password(connection_id: &str, password: Option<&str>) -> Result<(), String> {
    let entry = entry(connection_id)?;
    match password {
        Some(password) if password.len() > MAX_PASSWORD_BYTES => {
            Err("The password is too long.".into())
        }
        Some(password) => entry
            .set_password(password)
            .map_err(|error| format!("Could not save the password: {error}")),
        None => match entry.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(error) => Err(format!("Could not remove the password: {error}")),
        },
    }
}
