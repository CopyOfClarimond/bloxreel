use sha2::{Digest, Sha256};

// Hashes of the shipped Director templates are baked in at build time (see mcp.rs).
fn main() {
    let dir = std::path::Path::new("resources/director");
    let mut out = String::new();
    for (name, konst) in [("director.luau", "DIRECTOR_SHA256"), ("next.luau", "NEXT_SHA256"), ("trigger.luau", "TRIGGER_SHA256")] {
        let p = dir.join(name);
        println!("cargo:rerun-if-changed={}", p.display());
        let s = std::fs::read_to_string(&p)
            .unwrap_or_else(|_| panic!("missing {} - run `npm run prepare:resources` in apps/desktop", p.display()))
            .replace("\r\n", "\n");
        out += &format!("pub const {konst}: &str = \"{:x}\";\n", Sha256::digest(s.as_bytes()));
    }
    std::fs::write(std::path::Path::new(&std::env::var("OUT_DIR").unwrap()).join("hashes.rs"), out).unwrap();
    tauri_build::build();
}
