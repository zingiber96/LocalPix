# LocalPix additions to electron-builder's Windows installer (NSIS).
# electron-builder picks this file up automatically from build/.
#
# Letting people choose the install folder brings two hazards that
# electron-builder's defaults don't cover:
#
#   1. Its uninstaller runs `RMDir /r $INSTDIR`, and every upgrade runs the
#      uninstaller first. If someone picks a folder that already holds their
#      photos (say D:\LocalPix Photos), an upgrade would delete the photos.
#   2. It removes the old version before it finds out whether the new folder
#      is writable, so a bad choice could leave no working app at all.
#
# So: the app always goes into a folder of its own, the uninstaller only
# deletes files the app shipped, and the folder is checked before anything
# changes. scripts/test-windows-installer.ps1 covers all three.

# "LocalPix" with its leading backslash, and the length of that text.
!define LOCALPIX_SUBDIR "\LocalPix"
!define LOCALPIX_SUBDIR_LEN 9

# Skip the "for me / for all users" page: installing for the current user is
# what LocalPix has always done, and it needs no admin password. An existing
# all-users install, or the /allusers switch, still gets the original flow.
!macro customInstallMode
  !ifndef BUILD_UNINSTALLER
    ${If} $hasPerMachineInstallation == "0"
    ${OrIf} $hasPerUserInstallation == "1"
      StrCpy $isForceCurrentInstall "1"
    ${EndIf}
  !endif
!macroend

# electron-builder only inserts this macro into the installer, not into the
# uninstaller, so the functions below never go unused there.
!macro customPageAfterChangeDir
  # Runs between the folder page and the copy step. It shows nothing.
  Page custom localpixPrepareInstDir

  # Sets $R0 to "1" if $INSTDIR exists and has anything in it.
  Function localpixInstDirHasFiles
    Push $0
    Push $1
    StrCpy $R0 "0"
    ClearErrors
    FindFirst $0 $1 "$INSTDIR\*.*"
    ${DoUntil} ${Errors}
      ${If} $1 != "."
      ${AndIf} $1 != ".."
        StrCpy $R0 "1"
        ${ExitDo}
      ${EndIf}
      FindNext $0 $1
    ${Loop}
    FindClose $0
    ClearErrors
    Pop $1
    Pop $0
  FunctionEnd

  # Point $INSTDIR at a folder that belongs to LocalPix alone: either an
  # existing LocalPix install, or a new/empty folder named LocalPix.
  Function localpixPrepareInstDir
    Push $0
    Push $R0

    # "D:\" -> "D:", so that appending below gives "D:\LocalPix".
    StrCpy $0 $INSTDIR 1 -1
    ${If} $0 == "\"
      StrCpy $INSTDIR $INSTDIR -1
    ${EndIf}

    ${Do}
      # An existing install: upgrade it in place.
      ${If} ${FileExists} "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
      ${AndIf} ${FileExists} "$INSTDIR\resources\app.asar"
        ${ExitDo}
      ${EndIf}

      StrCpy $0 $INSTDIR "" -${LOCALPIX_SUBDIR_LEN}
      ${If} $0 == "${LOCALPIX_SUBDIR}"
        Call localpixInstDirHasFiles
        ${If} $R0 == "0"
          ${ExitDo}
        ${EndIf}
      ${EndIf}

      StrCpy $INSTDIR "$INSTDIR${LOCALPIX_SUBDIR}"
    ${Loop}

    # Make sure we can write there while the old version is still intact. An
    # all-users install can only tell once it runs as administrator.
    ${If} $installMode == "CurrentUser"
    ${OrIf} ${UAC_IsAdmin}
      ClearErrors
      CreateDirectory "$INSTDIR"
      GetTempFileName $0 "$INSTDIR"
      ${If} ${Errors}
        MessageBox MB_OK|MB_ICONSTOP "$(^CantWrite)$INSTDIR" /SD IDOK
        SetErrorLevel 2
        Quit
      ${EndIf}
      Delete "$0"
      RMDir "$INSTDIR" # only succeeds if the folder is still empty
      ClearErrors
    ${EndIf}

    Pop $R0
    Pop $0
  FunctionEnd
!macroend

# Silent installs (/S, winget) show no pages, so do the same check up front.
#
# For an all-users install, electron-builder's install section would switch to
# all-users mode again, which puts back the folder from the command line.
# Switch here instead, and clear the variable that makes it do so.
!macro customInit
  ${If} ${Silent}
    ${If} $hasPerMachineInstallation == "1"
    ${AndIf} ${UAC_IsAdmin}
      !insertmacro setInstallModePerAllUsers
      StrCpy $hasPerMachineInstallation "0"
    ${EndIf}
    Call localpixPrepareInstDir
  ${EndIf}
!macroend

# Replaces `RMDir /r $INSTDIR`. Lists exactly what the app ships, so anything
# else in the folder survives. If an Electron update adds a file, the
# installer test fails with "left behind" and names it: add it here.
!macro customRemoveFiles
  SetOutPath $TEMP

  ClearErrors
  Delete "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
  ${If} ${Errors}
  ${AndIf} ${isUpdated}
    # Still running. Stop before removing anything; the installer retries.
    Abort "Can't remove $INSTDIR\${APP_EXECUTABLE_FILENAME}"
  ${EndIf}

  Delete "$INSTDIR\locales\*.pak"
  RMDir "$INSTDIR\locales"
  RMDir /r "$INSTDIR\resources\app.asar.unpacked"
  Delete "$INSTDIR\resources\app.asar"
  Delete "$INSTDIR\resources\app-update.yml"
  Delete "$INSTDIR\resources\elevate.exe"
  RMDir "$INSTDIR\resources"
  Delete "$INSTDIR\chrome_100_percent.pak"
  Delete "$INSTDIR\chrome_200_percent.pak"
  Delete "$INSTDIR\d3dcompiler_47.dll"
  Delete "$INSTDIR\dxcompiler.dll"
  Delete "$INSTDIR\dxil.dll"
  Delete "$INSTDIR\electron_wer.dll"
  Delete "$INSTDIR\ffmpeg.dll"
  Delete "$INSTDIR\icudtl.dat"
  Delete "$INSTDIR\libEGL.dll"
  Delete "$INSTDIR\libGLESv2.dll"
  Delete "$INSTDIR\LICENSE.electron.txt"
  Delete "$INSTDIR\LICENSES.chromium.html"
  Delete "$INSTDIR\resources.pak"
  Delete "$INSTDIR\snapshot_blob.bin"
  Delete "$INSTDIR\v8_context_snapshot.bin"
  Delete "$INSTDIR\vk_swiftshader.dll"
  Delete "$INSTDIR\vk_swiftshader_icd.json"
  Delete "$INSTDIR\vulkan-1.dll"
  Delete "$INSTDIR\uninstallerIcon.ico"
  Delete "$INSTDIR\${UNINSTALL_FILENAME}"
  RMDir "$INSTDIR" # only succeeds if nothing else is left
  ClearErrors
!macroend
