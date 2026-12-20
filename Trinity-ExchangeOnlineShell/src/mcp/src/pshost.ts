// PowerShell 7 host script. It runs as a long-lived child process: it reads one JSON request per
// line from stdin, runs it, and writes one JSON response per line to stdout (prefixed with a marker).
// It only ever calls cmdlets that belong to the connected Exchange Online / Security & Compliance
// session, so a request cannot run arbitrary PowerShell (Remove-Item, Invoke-Expression, ...).
export const PS_HOST_SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
[Console]::InputEncoding = New-Object System.Text.UTF8Encoding($false)

$script:Marker = '@@TRINITY@@'
$script:Service = ''
$script:Allowed = @()
$script:CoreModules = '^(Microsoft\.(PowerShell|WSMan)\.|PSReadLine$|PackageManagement$|PowerShellGet$|ThreadJob$|Pester$)'

function Send-Response([hashtable]$Body) {
  $line = $script:Marker + (ConvertTo-Json -InputObject $Body -Depth 6 -Compress)
  [Console]::Out.WriteLine($line)
  [Console]::Out.Flush()
}

# Converts parsed JSON into values cmdlets accept. { "__secureString": "text" } becomes a SecureString.
function ConvertTo-ParamValue($v) {
  if ($v -is [System.Collections.IDictionary]) {
    if ($v.Count -eq 1 -and $v.Contains('__secureString')) {
      return (ConvertTo-SecureString -String ([string]$v['__secureString']) -AsPlainText -Force)
    }
    $h = @{}
    foreach ($k in $v.Keys) { $h[$k] = ConvertTo-ParamValue $v[$k] }
    return $h
  }
  if (($v -is [System.Collections.IList]) -and ($v -isnot [string])) {
    $items = @()
    foreach ($i in $v) { $items += ,(ConvertTo-ParamValue $i) }
    return ,$items
  }
  return $v
}

function Connect-Service($req) {
  $svc = [string]$req.service
  if ($svc -ne 'exchange' -and $svc -ne 'compliance') { throw "Unknown service '$svc'." }
  if (-not (Get-Module -ListAvailable -Name ExchangeOnlineManagement)) {
    throw "The ExchangeOnlineManagement module is not installed. Run in pwsh: Install-Module ExchangeOnlineManagement -Scope CurrentUser"
  }
  Import-Module ExchangeOnlineManagement -ErrorAction Stop
  Import-Module Microsoft.PowerShell.Management, Microsoft.PowerShell.Utility, Microsoft.PowerShell.Security -ErrorAction SilentlyContinue
  $before = @((Get-Module).Name)

  $a = @{}
  if ($svc -eq 'exchange') { $a['ShowBanner'] = $false }
  if ($req.environment) { $a['ExchangeEnvironmentName'] = [string]$req.environment }

  if ($req.mode -eq 'certificate') {
    $a['AppId'] = [string]$req.appId
    $a['Organization'] = [string]$req.organization
    if ($req.certificateThumbprint) {
      $a['CertificateThumbprint'] = [string]$req.certificateThumbprint
    } elseif (([string]$req.certificatePath) -match '\.(pfx|p12)$') {
      $a['CertificateFilePath'] = [string]$req.certificatePath
      if ($req.certificatePassword) {
        $a['CertificatePassword'] = ConvertTo-SecureString -String ([string]$req.certificatePassword) -AsPlainText -Force
      }
    } else {
      # PEM file holding both the certificate and the private key
      $pem = [System.Security.Cryptography.X509Certificates.X509Certificate2]::CreateFromPemFile([string]$req.certificatePath)
      try {
        $cert = [System.Security.Cryptography.X509Certificates.X509Certificate2]::new($pem.Export([System.Security.Cryptography.X509Certificates.X509ContentType]::Pfx))
      } catch {
        $cert = $pem
      }
      $a['Certificate'] = $cert
    }
  } else {
    if ($req.userPrincipalName) { $a['UserPrincipalName'] = [string]$req.userPrincipalName }
    if ($req.device) { $a['Device'] = $true }
  }

  if ($svc -eq 'exchange') { Connect-ExchangeOnline @a | Out-Null } else { Connect-IPPSSession @a | Out-Null }

  $script:Service = $svc
  $new = @((Get-Module).Name | Where-Object { ($before -notcontains $_) -and ($_ -notmatch $script:CoreModules) })
  $script:Allowed = @('ExchangeOnlineManagement') + $new
}

function Invoke-ShellCmdlet($req) {
  $name = [string]$req.cmdlet
  if ($name -notmatch '^[A-Za-z]+-[A-Za-z0-9]+$') { throw "Invalid cmdlet name '$name'. Expected Verb-Noun." }
  if ($name -match '^(Connect|Disconnect)-') { throw "Connect-/Disconnect- cmdlets are managed by the server." }

  $cmd = Get-Command -Name $name -ErrorAction SilentlyContinue | Select-Object -First 1
  if (-not $cmd) { throw "Cmdlet '$name' was not found in the connected $($script:Service) session." }
  if ($script:Allowed -notcontains $cmd.ModuleName) {
    throw "Blocked: '$name' does not belong to the connected $($script:Service) session (module '$($cmd.ModuleName)')."
  }

  $p = @{}
  if ($req.parameters) { $p = ConvertTo-ParamValue $req.parameters }
  foreach ($k in @($p.Keys)) {
    if ($k -notmatch '^[A-Za-z][A-Za-z0-9]*$') { throw "Invalid parameter name '$k'." }
  }

  $all = @(& $cmd @p 3>&1)
  $warnings = @($all | Where-Object { $_ -is [System.Management.Automation.WarningRecord] } | ForEach-Object { [string]$_.Message })
  $items = @($all | Where-Object { $_ -isnot [System.Management.Automation.WarningRecord] })

  if ($req.select) {
    $props = @($req.select | ForEach-Object { [string]$_ })
    foreach ($s in $props) { if ($s -notmatch '^[A-Za-z0-9_*.]+$') { throw "Invalid property name '$s'." } }
    $items = @($items | Select-Object -Property $props)
  }

  $total = $items.Count
  $max = 1000
  if ($req.maxItems) { $max = [int]$req.maxItems }
  if ($items.Count -gt $max) { $items = @($items | Select-Object -First $max) }

  $depth = 4
  if ($req.depth) { $depth = [int]$req.depth }
  $json = ConvertTo-Json -InputObject $items -Depth $depth -Compress -EnumsAsStrings

  return @{ json = $json; total = $total; warnings = $warnings }
}

function Get-ShellStatus {
  $mod = Get-Module -ListAvailable -Name ExchangeOnlineManagement | Sort-Object Version -Descending | Select-Object -First 1
  $info = $null
  try {
    $info = @(Get-ConnectionInformation | Select-Object Name, State, TokenStatus, UserPrincipalName, TenantID, Organization, ConnectionUri)
  } catch { $info = $null }
  $ver = $null
  if ($mod) { $ver = $mod.Version.ToString() }
  $o = @{ service = $script:Service; psVersion = $PSVersionTable.PSVersion.ToString(); moduleVersion = $ver; connection = $info }
  return (ConvertTo-Json -InputObject $o -Depth 5 -Compress)
}

while ($true) {
  $line = [Console]::In.ReadLine()
  if ($null -eq $line) { break }
  if ([string]::IsNullOrWhiteSpace($line)) { continue }
  $id = $null
  try {
    $req = $line | ConvertFrom-Json -AsHashtable
    $id = $req.id
    switch ([string]$req.op) {
      'connect' {
        Connect-Service $req
        Send-Response @{ id = $id; ok = $true; resultJson = '{"connected":true}' }
      }
      'invoke' {
        $r = Invoke-ShellCmdlet $req
        Send-Response @{ id = $id; ok = $true; resultJson = $r.json; total = $r.total; warnings = $r.warnings }
      }
      'status' {
        Send-Response @{ id = $id; ok = $true; resultJson = (Get-ShellStatus) }
      }
      'disconnect' {
        try { Disconnect-ExchangeOnline -Confirm:$false | Out-Null } catch { }
        Send-Response @{ id = $id; ok = $true; resultJson = '{"disconnected":true}' }
        exit 0
      }
      default { throw "Unknown operation '$($req.op)'." }
    }
  } catch {
    Send-Response @{ id = $id; ok = $false; error = $_.Exception.Message; errorId = [string]$_.FullyQualifiedErrorId; errorType = $_.Exception.GetType().FullName }
  }
}
`;
