# NYC Listings - beginner Windows launcher
# This script prompts for secrets instead of saving them in the project files.

Write-Host ""
Write-Host "NYC Listings - Start Server" -ForegroundColor Cyan
Write-Host ""

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    Write-Host "Node.js was not found. Install Node.js 18 or newer first." -ForegroundColor Red
    exit 1
}

$rentCastKey = Read-Host "RentCast API key"

$adminUsername = Read-Host "Admin username [admin]"
if ([string]::IsNullOrWhiteSpace($adminUsername)) {
    $adminUsername = "admin"
}

$securePassword = Read-Host "Admin password" -AsSecureString
$passwordPointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($securePassword)

try {
    $plainPassword = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($passwordPointer)

    if ([string]::IsNullOrWhiteSpace($plainPassword)) {
        Write-Host "Admin password cannot be blank." -ForegroundColor Red
        exit 1
    }

    $env:RENTCAST_API_KEY = $rentCastKey
    $env:ADMIN_USERNAME = $adminUsername
    $env:ADMIN_PASSWORD = $plainPassword

    Write-Host ""
    Write-Host "Starting http://localhost:3000" -ForegroundColor Green
    Write-Host "RentCast will refresh once per NYC borough at the start of each week." -ForegroundColor DarkGray
    Write-Host "Custom listings are stored separately in data/custom_listings.csv." -ForegroundColor DarkGray
    Write-Host "Press Ctrl+C to stop the server." -ForegroundColor DarkGray
    Write-Host ""

    node server.js
}
finally {
    if ($passwordPointer -ne [IntPtr]::Zero) {
        [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($passwordPointer)
    }

    Remove-Item Env:RENTCAST_API_KEY -ErrorAction SilentlyContinue
    Remove-Item Env:ADMIN_USERNAME -ErrorAction SilentlyContinue
    Remove-Item Env:ADMIN_PASSWORD -ErrorAction SilentlyContinue
}
