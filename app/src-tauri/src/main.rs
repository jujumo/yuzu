// The application on a PC. Everything is in lib.rs, which Android starts by another way.

// No console window next to the application on Windows.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    yuzu_lib::run()
}
