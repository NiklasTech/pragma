use std::sync::atomic::{AtomicU32, Ordering};

use tauri::{WebviewWindow, Window, WindowEvent};

pub const HEADER_HEIGHT: f64 = 40.0;

/// Above this header height the taller native toolbar fits better than the compact one.
const COMPACT_TOOLBAR_MAX: f64 = 44.0;

/// The height of the webview header, which changes with density and UI scale.
static HEADER_HEIGHT_PX: AtomicU32 = AtomicU32::new(HEADER_HEIGHT as u32);

pub fn set_header_height(height: u32) {
    HEADER_HEIGHT_PX.store(height, Ordering::Relaxed);
}

fn header_height() -> f64 {
    f64::from(HEADER_HEIGHT_PX.load(Ordering::Relaxed))
}

pub fn align_webview(window: &WebviewWindow) {
    if let Ok(ptr) = window.ns_window() {
        unsafe { install_toolbar(ptr) }
    }
}

pub fn on_window_event(window: &Window, event: &WindowEvent) {
    if let WindowEvent::Focused(true) | WindowEvent::ScaleFactorChanged { .. } = event {
        if let Ok(ptr) = window.ns_window() {
            unsafe { install_toolbar(ptr) }
        }
    }
}

/// Gives the window an empty native toolbar. macOS then draws a taller title bar and places
/// and centers the traffic lights itself, during live resize and around fullscreen too, so
/// nothing has to move them back after AppKit's layout.
unsafe fn install_toolbar(ns_window: *mut std::ffi::c_void) {
    use objc2::MainThreadMarker;
    use objc2_app_kit::{NSToolbar, NSWindow, NSWindowToolbarStyle};

    if ns_window.is_null() {
        return;
    }
    let Some(mtm) = MainThreadMarker::new() else {
        return;
    };
    let window = &*ns_window.cast::<NSWindow>();
    if window.toolbar().is_none() {
        let toolbar = NSToolbar::new(mtm);
        toolbar.setAllowsUserCustomization(false);
        window.setToolbar(Some(&toolbar));
    }
    let style = if header_height() > COMPACT_TOOLBAR_MAX {
        NSWindowToolbarStyle::Unified
    } else {
        NSWindowToolbarStyle::UnifiedCompact
    };
    if window.toolbarStyle() != style {
        window.setToolbarStyle(style);
    }
}
