# Now-playing helper for Live Audio Visualizer (Windows 10/11, built-in PowerShell, nothing to install).
# Serves the song, position and play state that Windows shows in its media controls as JSON on
# http://localhost:8788/now. Read-only: it never controls playback, stores or sends anything.
# Keep this file ASCII: Windows PowerShell 5.1 misreads UTF-8 without a BOM.
param(
    [int]$Port = 8788,
    # Only pages from these origins may read the response, so other websites can't see what you play
    [string[]]$AllowedOrigins = @(
        'http://localhost:8080',
        'http://127.0.0.1:8080',
        'https://tanishq-haldiya.github.io'
    )
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime

# Windows PowerShell can't await WinRT calls directly; turn them into .NET tasks
$asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and
    $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
})[0]
function Wait-WinRt($Operation, [type]$ResultType) {
    $task = $asTask.MakeGenericMethod($ResultType).Invoke($null, @($Operation))
    if (-not $task.Wait(2000)) { throw 'Windows media controls did not answer' }
    $task.Result
}

$managerType = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType = WindowsRuntime]
$propertiesType = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties, Windows.Media.Control, ContentType = WindowsRuntime]
$manager = Wait-WinRt ($managerType::RequestAsync()) $managerType

function Get-NowPlaying {
    # Prefer the session Windows considers current; otherwise any other one that is playing
    $current = $manager.GetCurrentSession()
    $session = $current
    if (-not $current -or "$($current.GetPlaybackInfo().PlaybackStatus)" -ne 'Playing') {
        foreach ($s in $manager.GetSessions()) {
            if ("$($s.GetPlaybackInfo().PlaybackStatus)" -eq 'Playing') { $session = $s; break }
        }
    }
    if (-not $session) { return @{ active = $false } }

    $properties = Wait-WinRt ($session.TryGetMediaPropertiesAsync()) $propertiesType
    $info = $session.GetPlaybackInfo()
    $timeline = $session.GetTimelineProperties()
    $playing = "$($info.PlaybackStatus)" -eq 'Playing'

    # Players report the position only now and then, so add the time since that report
    $position = $null
    $duration = ($timeline.EndTime - $timeline.StartTime).TotalSeconds
    if ($timeline.LastUpdatedTime.Year -gt 2000 -and $duration -gt 0) {
        $position = ($timeline.Position - $timeline.StartTime).TotalSeconds
        if ($playing) {
            $rate = if ($info.PlaybackRate) { $info.PlaybackRate } else { 1 }
            $position += ([DateTimeOffset]::UtcNow - $timeline.LastUpdatedTime).TotalSeconds * $rate
        }
        $position = [math]::Round([math]::Max([double]0, [math]::Min([double]$position, [double]$duration)), 3)
    }
    @{
        active   = $true
        playing  = $playing
        title    = "$($properties.Title)"
        artist   = "$($properties.Artist)"
        album    = "$($properties.AlbumTitle)"
        position = $position
        duration = if ($duration -gt 0) { [math]::Round($duration, 3) } else { $null }
        app      = "$($session.SourceAppUserModelId)"
    }
}

$listener = New-Object System.Net.HttpListener
# A "localhost" address needs no administrator rights
$listener.Prefixes.Add("http://localhost:$Port/")
try {
    $listener.Start()
} catch {
    Write-Host "Could not start on port $Port. Is the helper already running?" -ForegroundColor Red
    exit 1
}
Write-Host "Now-playing helper is running. Keep this window open; press Ctrl+C to stop."

$lastTitle = ''
try {
    while ($listener.IsListening) {
        # Wait in short steps so Ctrl+C works
        $pending = $listener.GetContextAsync()
        while (-not $pending.Wait(250)) { }
        $context = $pending.Result
        $response = $context.Response
        try {
            $origin = $context.Request.Headers['Origin']
            $response.Headers.Add('Vary', 'Origin')
            $response.Headers.Add('Cache-Control', 'no-store')
            # Windows listens on every network interface, so turn away other devices explicitly
            if (-not $context.Request.IsLocal -or ($origin -and $AllowedOrigins -notcontains $origin)) {
                $response.StatusCode = 403
            } else {
                if ($origin) {
                    $response.Headers.Add('Access-Control-Allow-Origin', $origin)
                    $response.Headers.Add('Access-Control-Allow-Private-Network', 'true')
                }
                if ($context.Request.HttpMethod -eq 'OPTIONS') {
                    $response.StatusCode = 204
                } elseif ($context.Request.HttpMethod -ne 'GET' -or $context.Request.Url.AbsolutePath -ne '/now') {
                    $response.StatusCode = 404
                } else {
                    $now = Get-NowPlaying
                    if ($now.title -and $now.title -ne $lastTitle) {
                        $lastTitle = $now.title
                        Write-Host "$(Get-Date -Format HH:mm:ss)  $($now.artist) - $($now.title)"
                    }
                    $bytes = [Text.Encoding]::UTF8.GetBytes(($now | ConvertTo-Json -Compress))
                    $response.ContentType = 'application/json; charset=utf-8'
                    $response.ContentLength64 = $bytes.Length
                    $response.OutputStream.Write($bytes, 0, $bytes.Length)
                }
            }
        } catch {
            # One failed read (player closing, page gone) must not stop the helper
            Write-Host "$(Get-Date -Format HH:mm:ss)  $($_.Exception.Message)" -ForegroundColor DarkYellow
            try { $response.StatusCode = 500 } catch { }
        } finally {
            try { $response.Close() } catch { }
        }
    }
} finally {
    $listener.Close()
}
