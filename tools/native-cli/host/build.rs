fn main() {
    let target = std::env::var("TARGET").expect("cargo target");
    println!("cargo:rustc-env=RELAVIUM_TARGET={target}");
}
