{
  description = "Rook development environment";

  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixpkgs-unstable";

  outputs =
    { nixpkgs, ... }:
    let
      forEachSystem = nixpkgs.lib.genAttrs [
        "aarch64-darwin"
        "x86_64-linux"
      ];
      node = forEachSystem (system: nixpkgs.legacyPackages.${system}.nodejs_24);
    in
    {
      packages = forEachSystem (system: {
        node = node.${system};
        linux = import ./nix/linux.nix { pkgs = nixpkgs.legacyPackages.${system}; };
      });
      devShells = forEachSystem (
        system:
        import ./nix/shells.nix {
          pkgs = nixpkgs.legacyPackages.${system};
          node = node.${system};
        }
      );
    };
}
