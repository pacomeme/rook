{ pkgs }:
let
  manifest = builtins.readFile ../package.blood;
  # Only a complete toolchain declaration line can select an archive.
  pins = builtins.filter (pin: pin != null) (
    map (builtins.match "[ \t]*toolchain:[ \t]*\"([0-9]+\\.[0-9]+\\.[0-9]+)\"[ \t]*\r?") (
      pkgs.lib.splitString "\n" manifest
    )
  );
  version =
    if builtins.length pins == 1 then
      builtins.head (builtins.head pins)
    else
      throw "package.blood must declare exactly one Blood toolchain version";
  archives = builtins.fromJSON (builtins.readFile ../blood-archives.json);
  system = pkgs.stdenv.hostPlatform.system;
  release = archives.${version}.${system} or (throw "No Blood ${version} archive pinned for ${system}");
  name = "blood-${version}-${release.platform}.${release.extension}";
  archive = pkgs.fetchurl {
    url = "https://github.com/anomalyco/blood/releases/download/v${version}/${name}";
    sha256 = release.sha256;
  };
  inherit (pkgs.stdenv.hostPlatform) isLinux;
  blood = pkgs.runCommand "blood-${version}" {
    nativeBuildInputs = pkgs.lib.optionals isLinux [ pkgs.autoPatchelfHook ];
    buildInputs = pkgs.lib.optionals isLinux [ pkgs.glibc ];
  } ''
    mkdir -p "$out/bin" "$out/libexec/blood"
    tar -xzf ${archive} -C "$out/libexec/blood"
    test -x "$out/libexec/blood/${release.compiler}"
    test -s "$out/libexec/blood/${release.stdStore}/sysroot.k2"
    ${pkgs.lib.optionalString isLinux ''
      # Load Nix glibc for the compiler and its LLVM. The standard-library
      # store also contains content-addressed ELF files; leave them intact.
      autoPatchelf --no-recurse "$out/libexec/blood"
    ''}
    ln -s "$out/libexec/blood/${release.compiler}" "$out/bin/blood"
  '';
in
{
  inherit blood;
  stdStore = "${blood}/libexec/blood/${release.stdStore}";
}
