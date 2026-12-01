param(
    [Parameter(Mandatory)] [string]$Credencial,
    [string]$Porta
)

$ErrorActionPreference = 'Stop'
$dispositivo = Get-Content -LiteralPath $Credencial -Raw | ConvertFrom-Json
if (!$dispositivo.apiKey -or !$dispositivo.banco -or !$dispositivo.email -or !$dispositivo.senhaDispositivo) {
    throw 'Arquivo de credencial do dispositivo incompleto.'
}
if (!$Porta) {
    $portas = [IO.Ports.SerialPort]::GetPortNames()
    if ($portas.Count -eq 1) { $Porta = $portas[0] }
    else { $Porta = Read-Host ("Porta do ESP32 (" + ($portas -join ', ') + ")") }
}
$rede = Read-Host 'Nome da rede Wi-Fi com acesso à internet (2,4 GHz)'
$senha = Read-Host 'Senha dessa rede Wi-Fi' -AsSecureString
$senhaTexto = [Net.NetworkCredential]::new('', $senha).Password
$bytes = [Text.Encoding]::UTF8
if ($bytes.GetByteCount($rede) -notin 1..32 -or ($senhaTexto.Length -and
    $bytes.GetByteCount($senhaTexto) -notin 8..64)) { throw 'Nome ou senha da rede Wi-Fi inválidos.' }

$serial = [IO.Ports.SerialPort]::new($Porta, 115200)
$serial.Encoding = [Text.UTF8Encoding]::new($false)
$serial.NewLine = "`n"
$serial.ReadTimeout = 700
try {
    $serial.Open()
    $enviar = @{
        ssid = $rede
        senhaWifi = $senhaTexto
        apiKey = $dispositivo.apiKey
        banco = $dispositivo.banco
        email = $dispositivo.email
        senhaDispositivo = $dispositivo.senhaDispositivo
    } | ConvertTo-Json -Compress
    Start-Sleep -Milliseconds 1800
    $serial.DiscardInBuffer()
    $serial.WriteLine("NUVEM $enviar")
    $limite = [DateTime]::UtcNow.AddSeconds(10)
    do {
        try { $linha = $serial.ReadLine().Trim() }
        catch [TimeoutException] { continue }
        if ($linha -eq 'AQUA_NUVEM OK') {
            Write-Output 'Configuração recebida pelo ESP32. Aguarde o primeiro envio no painel do Firebase.'
            return
        }
        if ($linha -like 'AQUA_NUVEM ERRO*') { throw $linha }
    } while ([DateTime]::UtcNow -lt $limite)
    throw 'O ESP32 não confirmou a configuração. Verifique a porta e se o firmware Firebase está gravado.'
}
finally {
    $serial.Dispose()
    $senha.Dispose()
}
