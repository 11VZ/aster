; Remove Aster's browser registration when it is uninstalled (not when it is updated: the new
; version keeps the registration, so Aster stays the default browser).
!macro customUnInstall
  ${ifNot} ${isUpdated}
    DeleteRegKey HKCU "Software\Clients\StartMenuInternet\Aster"
    DeleteRegValue HKCU "Software\RegisteredApplications" "Aster"
    DeleteRegKey HKCU "Software\Classes\AsterURL"
    DeleteRegKey HKCU "Software\Classes\AsterHTML"
  ${endIf}
!macroend
