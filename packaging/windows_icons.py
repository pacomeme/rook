"""Verify that the Windows executables carry the full Rook icon."""

import ctypes
import struct
from ctypes import wintypes

from common import PackageError, require

RT_ICON = 3
RT_GROUP_ICON = 14
LOAD_LIBRARY_AS_DATAFILE = 0x02
ICON_SIZES = {16, 20, 24, 32, 40, 48, 64, 128, 256}
ICON_HEADER = struct.Struct("<HHH")
ICO_ENTRY = struct.Struct("<12sI")
GROUP_ENTRY = struct.Struct("<12sH")


def check_icon(ico, read_resource, group_name):
    """Check the icon directory and each referenced resource against the source ICO."""
    count = len(ICON_SIZES)
    header = ICON_HEADER.pack(0, 1, count)
    directory_end = len(header) + count * ICO_ENTRY.size
    require(
        ico.startswith(header) and len(ico) >= directory_end,
        f"expected {count} images in the Rook ICO directory",
    )
    group = read_resource(RT_GROUP_ICON, group_name)
    require(
        group.startswith(header)
        and len(group) == len(header) + count * GROUP_ENTRY.size,
        f"expected {count} images in icon group {group_name!r}",
    )

    remaining_sizes = ICON_SIZES.copy()
    for (entry, offset), (embedded, resource_id) in zip(
        ICO_ENTRY.iter_unpack(ico[len(header) : directory_end]),
        GROUP_ENTRY.iter_unpack(group[len(header) :]),
    ):
        width, height = (dimension or 256 for dimension in entry[:2])
        require(
            width == height and width in remaining_sizes,
            f"unexpected or duplicate ICO size: {width}x{height}",
        )
        remaining_sizes.remove(width)
        require(
            embedded == entry, f"embedded icon directory differs at {width}x{height}"
        )
        length = struct.unpack_from("<I", entry, 8)[0]
        require(
            length > 0 and directory_end <= offset <= len(ico) - length,
            f"invalid ICO image bounds at {width}x{height}",
        )
        require(
            read_resource(RT_ICON, resource_id) == ico[offset : offset + length],
            f"embedded icon image differs at {width}x{height} (resource {resource_id})",
        )


def verify_icon(executable, icon, *, group_name):
    """Read icon resources through Win32 without executing the PE."""
    ico = icon.read_bytes()
    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel.LoadLibraryExW.argtypes = (wintypes.LPCWSTR, wintypes.HANDLE, wintypes.DWORD)
    kernel.LoadLibraryExW.restype = wintypes.HMODULE
    kernel.FindResourceW.argtypes = (wintypes.HMODULE, ctypes.c_void_p, ctypes.c_void_p)
    kernel.FindResourceW.restype = wintypes.HRSRC
    kernel.SizeofResource.argtypes = (wintypes.HMODULE, wintypes.HRSRC)
    kernel.SizeofResource.restype = wintypes.DWORD
    kernel.LoadResource.argtypes = (wintypes.HMODULE, wintypes.HRSRC)
    kernel.LoadResource.restype = wintypes.HGLOBAL
    kernel.LockResource.argtypes = (wintypes.HGLOBAL,)
    kernel.LockResource.restype = ctypes.c_void_p
    kernel.FreeLibrary.argtypes = (wintypes.HMODULE,)
    kernel.FreeLibrary.restype = wintypes.BOOL

    def checked(result, action):
        if not result:
            raise PackageError(f"{action}: {ctypes.WinError(ctypes.get_last_error())}")
        return result

    def read_resource(kind, name):
        # Win32 uses either a string pointer or a 16-bit ordinal as a resource name.
        identifier = ctypes.c_wchar_p(name) if isinstance(name, str) else name
        resource = checked(
            kernel.FindResourceW(module, identifier, kind),
            f"cannot find resource type {kind}, name {name!r}",
        )
        length = checked(
            kernel.SizeofResource(module, resource), f"cannot size {name!r}"
        )
        require(length <= len(ico), f"resource {name!r} is larger than the source ICO")
        data = checked(kernel.LoadResource(module, resource), f"cannot load {name!r}")
        # LockResource gives a pointer into the module mapping, valid until FreeLibrary.
        address = kernel.LockResource(data)
        require(address, f"cannot access resource {name!r}")
        return ctypes.string_at(address, length)

    try:
        module = checked(
            kernel.LoadLibraryExW(
                str(executable.resolve()), None, LOAD_LIBRARY_AS_DATAFILE
            ),
            "cannot open executable as a resource file",
        )
        try:
            check_icon(ico, read_resource, group_name)
        finally:
            checked(kernel.FreeLibrary(module), "cannot close resource file")
    except PackageError as error:
        raise PackageError(f"Windows icon check for {executable}: {error}") from error
