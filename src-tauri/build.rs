fn main() {
    let target_os = std::env::var("CARGO_CFG_TARGET_OS").unwrap_or_default();
    if target_os == "macos" {
        cc::Build::new()
            .file("native/icon.m")
            .flag("-fobjc-arc")
            .compile("primemark_icon");
        // 打印链路要直接碰 WKWebView / NSPrintOperation，手写 ARC 反而容易被
        // 模态会话持有关系绊住，这里按默认（MRC）编译，只保留一个静态 delegate。
        cc::Build::new()
            .file("native/print_pdf.m")
            .compile("primemark_print_pdf");
        println!("cargo:rustc-link-lib=framework=Cocoa");
        println!("cargo:rustc-link-lib=framework=Quartz");
        println!("cargo:rustc-link-lib=framework=WebKit");
    }
    tauri_build::build()
}