#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

const VERSION: &str = env!("CARGO_PKG_VERSION");

fn print_version() {
    println!("{VERSION}");
}

fn print_help() {
    println!("Pragma IDE");
    println!();
    println!("Usage: pragma [OPTIONS] [PATH]");
    println!();
    println!("Arguments:");
    println!("  [PATH]  Project folder to open");
    println!();
    println!("Options:");
    println!("  -v, --version  Print version");
    println!("  -h, --help     Print help");
}

/// A Windows release build has no console of its own: print into the terminal that started it.
fn attach_parent_console() {
    #[cfg(windows)]
    unsafe {
        use windows::Win32::System::Console::{AttachConsole, ATTACH_PARENT_PROCESS};
        let _ = AttachConsole(ATTACH_PARENT_PROCESS);
    }
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    if args.get(1).map(String::as_str) == Some(app_lib::ai::child_sessions::BRIDGE_FLAG) {
        std::process::exit(app_lib::run_child_sessions_bridge());
    }
    if args.iter().any(|arg| arg == "--version" || arg == "-v") {
        attach_parent_console();
        print_version();
        return;
    }
    if args.iter().any(|arg| arg == "--help" || arg == "-h") {
        attach_parent_console();
        print_help();
        return;
    }
    app_lib::run();
}
