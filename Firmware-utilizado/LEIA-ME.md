# Aquário ESP32 com Firebase

O passo a passo está em `Manual-Nemo-WiFi-Firmware-Firebase.pdf`. Na cópia em Downloads, a credencial individual da placa fica em `../00-Acesso-privado`. O código e o binário carregam a configuração da rede local do ESP32. Guarde esta pasta para manutenção.

O painel publicado está em **https://aquario-nemo-esp32-78284.web.app/painel**, no projeto Firebase `aquario-nemo-esp32-78284`. O pacote inclui a configuração pública e as regras publicadas. A credencial individual da placa fica em um arquivo privado separado.

O sketch Arduino está em `Fonte/Aquario/Aquario.ino`. Os arquivos `.h` e `.cpp` ficam junto dele. Use a placa ESP32 Dev Module e instale as bibliotecas OneWire, DallasTemperature e U8g2. O painel local continua na rede **Aquario**, no endereço **http://192.168.4.1**. O Wi‑Fi que dá acesso à internet deve ser de 2,4 GHz e ter uma sub-rede distinta de `192.168.4.0/24`. Em modo manual, o ESP32 inicia com a circulação ligada e mantém o display, os sensores e o painel local disponíveis durante falhas de internet.

O Firebase usa Hosting, Authentication e Realtime Database. Qualquer visitante pode ver pH, temperatura, o modo de calibração e o histórico público, além de acionar a circulação. A conta `nemo` e a conta Google autorizada podem editar o nome, a espécie e as faixas de alerta. Em condições normais, o ESP32 publica em cerca de 5 segundos na rede testada (3 segundos de espera após cada envio), consulta a circulação a cada 5 segundos e grava uma amostra a cada 5 minutos. O histórico usa até 2.016 posições e a interface exibe até sete dias.

O Firebase recebe um pedido de ligar ou desligar com validade de 60 segundos. O painel confirma quando o ESP32 declara ter aplicado o comando ao relé. Depois da confirmação, outro pedido pode ser enviado imediatamente. A confirmação indica o estado da saída D26. O aplicativo marca a última leitura como desatualizada após cerca de 20 segundos sem publicação.

Para mudar a rede de internet, conecte o celular à rede **Aquario** e abra **http://192.168.4.1/wifi**. Informe o nome e a senha da nova rede de 2,4 GHz. O formulário local funciona durante falta de internet.

### Ciclos e recuperação
Em **Configurações**, ative os ciclos e preencha o intervalo entre partidas (2 a 1440 min) e o tempo ligado (pelo menos 1 min e menor que o intervalo). No painel local, use http://192.168.4.1/ciclo. A placa espera o intervalo antes do primeiro acionamento, inclusive após reiniciar, e executa o ciclo sem depender da internet. Para comandar o relé manualmente, desative os ciclos.
O supervisor reinicia a placa quando o loop principal fica cerca de 20 s sem responder ou a tarefa de rede fica cerca de 65 s travada. A calibração, o perfil e o Wi-Fi são preservados. O painel sinaliza ausência de dados novos após cerca de 20 s.
## Implantação em outro projeto

1. Autentique-se no Firebase CLI e selecione ou crie um projeto. Crie uma instância do Realtime Database em modo bloqueado. Cadastre um aplicativo Web e salve o objeto `firebaseConfig` em JSON.
2. Habilite Google e E-mail/senha no Firebase Authentication. O proprietário entra com Google. Para oferecer login por usuário `nemo`, cadastre no Authentication a conta `nemo@ID-DO-PROJETO.example.com` com uma senha própria e defina `AQUARIO_UID_EDITOR` com o UID dela ao executar o próximo passo. A placa usa uma credencial gerada separadamente para publicar leituras e consultar pedidos.
3. No terminal, entre na pasta `Firebase` dentro de `Firmware-utilizado` e execute:

   `node preparar.mjs caminho/config-web.json NOME-DO-BANCO.firebaseio.com dono@example.com caminho/privado/dispositivo-aquario.json`

   O gerador salva a credencial em um arquivo separado. Mantenha esse arquivo fora da pasta `public` e fora de cópias compartilhadas. A configuração pública usa apenas a chave Web do Firebase e os identificadores do projeto. Em outro local, preserve o host exato da instância regional.

4. Publique com `firebase deploy --only database,hosting --project ID-DO-PROJETO`. O painel usa a URL HTTPS informada pelo Hosting.
5. Depois de gravar a placa, volte à pasta `Firmware-utilizado`, feche o Monitor Serial e execute:

   `.\Vincular-ESP.ps1 -Credencial caminho/privado/dispositivo-aquario.json -Porta COM6`

   Informe o nome e a senha do Wi‑Fi da instalação quando o utilitário solicitar. A senha é digitada no terminal e enviada pela USB para a memória da placa. Para verificar a conexão pelo Monitor Serial a 115200 baud, envie `NUVEM ESTADO` com quebra de linha. `NUVEM LIMPAR` apaga a configuração de conexão da placa.
