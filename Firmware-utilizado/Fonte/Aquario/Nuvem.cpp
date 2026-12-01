#include "Nuvem.h"
#include "Supervisao.h"
#include "GoogleRoots.h"
#include <HTTPClient.h>
#include <NetworkClientSecure.h>
#include <Preferences.h>
#include <WiFi.h>
#include <cJSON.h>
#include <esp_timer.h>
#include <sys/time.h>
#include <atomic>
#include <cstring>
#include <ctime>

namespace {
constexpr uint32_t INTERVALO_MS = 3000, TENTAR_WIFI_MS = 25000;
constexpr uint32_t RECUO_INICIAL_MS = 15000;
constexpr uint32_t TOKEN_MS = 50 * 60 * 1000;
constexpr uint32_t COMANDO_MS = 5000, VALIDADE_COMANDO_MS = 60000;
constexpr uint32_t HISTORICO_SEGUNDOS = 300, HISTORICO_SLOT_COUNT = 2016;
constexpr uint32_t TENTAR_HORA_MS = 45000;
constexpr time_t HORA_MINIMA = 1767225600;
constexpr size_t TELEMETRIA_MAX = 1088, PUBLICA_MAX = 192, PERFIL_MAX = 672;

struct Configuracao {
  char ssid[33], senhaWifi[65], apiKey[81], banco[112], email[96], senhaDispositivo[81];
};

struct Leitura {
  char json[TELEMETRIA_MAX];
  char publica[PUBLICA_MAX];
  char comando[37];
  bool rele;
  uint32_t capturadaEm;
};

struct PedidoPerfil { char json[PERFIL_MAX]; };

enum class Situacao { Desativada, Conectando, ConflitoIP, Relogio, Autenticando, ErroAuth, ErroBanco, Online, ErroInterno };
std::atomic<Situacao> situacao{Situacao::Desativada};
std::atomic<int> ultimoHttp{0};
Preferences ajustes;
bool gravaNaFlash = false;
QueueHandle_t filaConfig = nullptr, filaLeituras = nullptr, filaComandos = nullptr, filaPerfil = nullptr;
std::atomic<bool> publicacaoUrgente{false};

const char *textoSituacao() {
  switch (situacao.load()) {
    case Situacao::Desativada: return "desativada";
    case Situacao::Conectando: return "conectando-wifi";
    case Situacao::ConflitoIP: return "conflito-ip-192.168.4.0";
    case Situacao::Relogio: return "sincronizando-relogio";
    case Situacao::Autenticando: return "autenticando";
    case Situacao::ErroAuth: return "falha-autenticacao";
    case Situacao::ErroBanco: return "falha-publicacao";
    case Situacao::Online: return "online";
    default: return "falha-interna";
  }
}

bool identificador(const char *texto, bool host = false) {
  for (const char *p = texto; *p; ++p) {
    if (isAlphaNumeric(*p) || *p == '-' || (!host && *p == '_') || (host && *p == '.')) continue;
    return false;
  }
  return *texto;
}

bool copiaCampo(cJSON *json, const char *chave, char *saida, size_t capacidade, size_t minimo) {
  const char *valor = cJSON_GetStringValue(cJSON_GetObjectItemCaseSensitive(json, chave));
  if (!valor) return false;
  const size_t tamanho = strlen(valor);
  if (tamanho < minimo || tamanho >= capacidade) return false;
  memcpy(saida, valor, tamanho + 1);
  return true;
}

bool dadosConfiguracao(const char *linha, Configuracao &cfg) {
  cJSON *json = cJSON_ParseWithOpts(linha, nullptr, true);
  const bool ok = cJSON_IsObject(json) &&
    copiaCampo(json, "ssid", cfg.ssid, sizeof(cfg.ssid), 1) &&
    copiaCampo(json, "senhaWifi", cfg.senhaWifi, sizeof(cfg.senhaWifi), 0) &&
    (cfg.senhaWifi[0] == 0 || strlen(cfg.senhaWifi) >= 8) &&
    copiaCampo(json, "apiKey", cfg.apiKey, sizeof(cfg.apiKey), 10) &&
    identificador(cfg.apiKey) &&
    copiaCampo(json, "banco", cfg.banco, sizeof(cfg.banco), 12) &&
    identificador(cfg.banco, true) &&
    (String(cfg.banco).endsWith(".firebaseio.com") || String(cfg.banco).endsWith(".firebasedatabase.app")) &&
    copiaCampo(json, "email", cfg.email, sizeof(cfg.email), 5) &&
    copiaCampo(json, "senhaDispositivo", cfg.senhaDispositivo, sizeof(cfg.senhaDispositivo), 12);
  cJSON_Delete(json);
  return ok;
}

bool carregarConfiguracao(Configuracao &cfg) {
  return gravaNaFlash && ajustes.getBytesLength("configV1") == sizeof(cfg) &&
         ajustes.getBytes("configV1", &cfg, sizeof(cfg)) == sizeof(cfg) && cfg.apiKey[0] && cfg.banco[0];
}

bool gravarConfiguracao(const Configuracao &cfg) {
  if (!gravaNaFlash || !filaConfig || ajustes.putBytes("configV1", &cfg, sizeof(cfg)) != sizeof(cfg)) return false;
  xQueueOverwrite(filaConfig, &cfg);
  return true;
}

int solicitar(const String &url, const char *metodo, const char *dados, String *resposta = nullptr) {
  NetworkClientSecure tls;
  tls.setCACert(GOOGLE_ROOTS);
  tls.setHandshakeTimeout(5);
  HTTPClient cliente;
  cliente.setConnectTimeout(4500);
  cliente.setTimeout(4500);
  cliente.setReuse(false);
  if (!cliente.begin(tls, url)) return -1;
  cliente.addHeader("Content-Type", "application/json");
  const int codigo = cliente.sendRequest(metodo, dados);
  if (resposta && codigo == 200) *resposta = cliente.getString();
  cliente.end();
  return codigo;
}

int autenticar(const Configuracao &cfg, String &token) {
  cJSON *json = cJSON_CreateObject();
  if (!json) return -1;
  cJSON_AddStringToObject(json, "email", cfg.email);
  cJSON_AddStringToObject(json, "password", cfg.senhaDispositivo);
  cJSON_AddBoolToObject(json, "returnSecureToken", true);
  char *dados = cJSON_PrintUnformatted(json);
  cJSON_Delete(json);
  if (!dados) return -1;
  String resposta;
  const int codigo = solicitar(String("https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=") +
                                cfg.apiKey, "POST", dados, &resposta);
  cJSON_free(dados);
  if (codigo != 200) return codigo;

  json = cJSON_Parse(resposta.c_str());
  const char *id = cJSON_GetStringValue(cJSON_GetObjectItemCaseSensitive(json, "idToken"));
  token = id ? id : "";
  cJSON_Delete(json);
  return token.length() ? codigo : -1;
}

bool conflitaComPainel() {
  const uint32_t ip = WiFi.localIP();
  const uint32_t mascara = WiFi.subnetMask();
  return (ip & mascara) == (uint32_t(IPAddress(192, 168, 4, 1)) & mascara) ||
         (ip & uint32_t(IPAddress(255, 255, 255, 0))) == uint32_t(IPAddress(192, 168, 4, 0));
}

void lerComando(const String &resposta, ComandoFirebase &ultimo) {
  cJSON *json = cJSON_Parse(resposta.c_str());
  ComandoFirebase novo{};
  const cJSON *ligar = cJSON_GetObjectItemCaseSensitive(json, "ligar");
  const cJSON *criado = cJSON_GetObjectItemCaseSensitive(json, "criadoEm");
  if (cJSON_IsBool(ligar) && cJSON_IsNumber(criado) &&
      copiaCampo(json, "id", novo.id, sizeof(novo.id), 36) && identificador(novo.id) &&
      strcmp(novo.id, ultimo.id)) {
    timeval relogio{};
    gettimeofday(&relogio, nullptr);
    const double agora = double(relogio.tv_sec) * 1000.0 + relogio.tv_usec / 1000;
    const double idade = agora - criado->valuedouble;
    const double tempoLigado = esp_timer_get_time() / 1000.0;
    if (idade >= -2000 && idade < VALIDADE_COMANDO_MS && idade < tempoLigado - 2000) {
      novo.ligar = cJSON_IsTrue(ligar);
      ultimo = novo;
      xQueueOverwrite(filaComandos, &novo);
    }
  }
  cJSON_Delete(json);
}

void sincronizar(void *) {
  Configuracao cfg{};
  Leitura leitura{};
  ComandoFirebase ultimoComando{};
  String token;
  uint32_t proximoWifi = 0, proximoEnvio = 0, proximoComando = 0, obteveToken = 0;
  uint32_t espera = 0, ultimoPeriodo = 0, proximoPerfil = 0;
  uint32_t proximoRelogio = 0;
  bool comWifi = false;
  bool ntpPorIp = true;
  for (;;) {
    registrarRede();
    if (xQueueReceive(filaConfig, &cfg, pdMS_TO_TICKS(200)) == pdPASS) {
      WiFi.disconnect(true);
      token = "";
      ultimoHttp = 0;
      proximoWifi = millis();
      proximoEnvio = millis();
      proximoComando = millis();
      proximoPerfil = millis();
      espera = 0;
      ultimoPeriodo = 0;
      ultimoComando = {};
      comWifi = false;
    }
    const uint32_t agora = millis();
    if (!cfg.ssid[0]) {
      situacao = Situacao::Desativada;
      continue;
    }

    if (WiFi.status() != WL_CONNECTED) {
      comWifi = false;
      if (situacao.load() != Situacao::ConflitoIP) situacao = Situacao::Conectando;
      if (int32_t(agora - proximoWifi) >= 0) {
        WiFi.setAutoReconnect(false);
        WiFi.begin(cfg.ssid, cfg.senhaWifi);
        proximoWifi = agora + TENTAR_WIFI_MS;
      }
      continue;
    }
    if (conflitaComPainel()) {
      WiFi.disconnect(true);
      situacao = Situacao::ConflitoIP;
      proximoWifi = agora + 60000;
      continue;
    }
    if (!comWifi) {
      WiFi.STA.setDefault();
      if (WiFi.STA.dnsIP(0) == IPAddress(0, 0, 0, 0)) {
        WiFi.STA.dnsIP(0, IPAddress(8, 8, 8, 8));
        WiFi.STA.dnsIP(1, IPAddress(1, 1, 1, 1));
      }
    }
    if (!comWifi || (time(nullptr) < HORA_MINIMA && int32_t(agora - proximoRelogio) >= 0)) {
      if (ntpPorIp) configTime(0, 0, "216.239.35.0", "216.239.35.4", "pool.ntp.org");
      else configTime(0, 0, "time.google.com", "time.cloudflare.com", "pool.ntp.org");
      ntpPorIp = !ntpPorIp;
      proximoRelogio = agora + TENTAR_HORA_MS;
      comWifi = true;
    }
    if (time(nullptr) < HORA_MINIMA) {
      situacao = Situacao::Relogio;
      continue;
    }
    const bool urgente = publicacaoUrgente.exchange(false);
    const bool enviar = int32_t(agora - proximoEnvio) >= 0 || urgente;
    const bool consultar = int32_t(agora - proximoComando) >= 0;
    const bool consultarPerfil = int32_t(agora - proximoPerfil) >= 0;
    if (!enviar && !consultar && !consultarPerfil) continue;
    if (!token.length() || uint32_t(agora - obteveToken) >= TOKEN_MS) {
      if (int32_t(agora - proximoEnvio) < 0) continue;
      situacao = Situacao::Autenticando;
      const int codigo = autenticar(cfg, token);
      if (codigo != 200) {
        token = "";
        ultimoHttp = codigo;
        situacao = Situacao::ErroAuth;
        espera = constrain(espera * 2, RECUO_INICIAL_MS, uint32_t(120000));
        proximoEnvio = millis() + espera;
        proximoComando = proximoEnvio;
        continue;
      }
      obteveToken = millis();
    }
    const String base = String("https://") + cfg.banco + "/aquario";
    const String auth = String(".json?auth=") + token;
    if (enviar && xQueuePeek(filaLeituras, &leitura, 0) == pdPASS &&
        millis() - leitura.capturadaEm < 9000) {
      const uint32_t periodo = uint32_t(time(nullptr) / HISTORICO_SEGUNDOS);
      const bool gravarHistorico = periodo != ultimoPeriodo;
      String escrita;
      escrita.reserve(sizeof(leitura) * (gravarHistorico ? 2 : 1) + 120);
      escrita += "{\"estado\":";
      escrita += leitura.json;
      escrita += ",\"publico/estado\":";
      escrita.concat(leitura.publica, strlen(leitura.publica) - 1);
      escrita += leitura.rele ? ",\"circulacao\":true" : ",\"circulacao\":false";
      if (leitura.comando[0]) escrita += String(",\"ultimoComando\":\"") + leitura.comando + "\"";
      escrita += '}';
      if (gravarHistorico) {
        const uint32_t slot = periodo % HISTORICO_SLOT_COUNT;
        escrita += String(",\"historico/") + slot + "\":" + leitura.json;
        escrita += String(",\"publico/historico/") + slot + "\":" + leitura.publica;
      }
      escrita += '}';
      const int codigo = solicitar(base + auth + "&print=silent", "PATCH", escrita.c_str());
      const bool ok = codigo == 200 || codigo == 204;
      situacao = ok ? Situacao::Online : Situacao::ErroBanco;
      ultimoHttp = codigo;
      if (codigo == 401) token = "";
      espera = ok ? 0 : constrain(espera * 2, RECUO_INICIAL_MS, uint32_t(120000));
      proximoEnvio = millis() + (ok ? INTERVALO_MS : espera);

      if (ok && gravarHistorico) ultimoPeriodo = periodo;
    }
    if (consultar && token.length()) {
      String resposta;
      const int codigo = solicitar(base + "/comando" + auth, "GET", nullptr, &resposta);
      if (codigo == 200) lerComando(resposta, ultimoComando);
      if (codigo == 401) token = "";
      proximoComando = millis() + (codigo == 200 ? COMANDO_MS : RECUO_INICIAL_MS);
    }
    if (consultarPerfil && token.length()) {
      String resposta;
      const int codigo = solicitar(base + "/configuracao" + auth, "GET", nullptr, &resposta);
      if (codigo == 200 && resposta.startsWith("{") && resposta.length() < PERFIL_MAX) {
        PedidoPerfil pedido{};
        resposta.toCharArray(pedido.json, sizeof(pedido.json));
        xQueueOverwrite(filaPerfil, &pedido);
      }
      if (codigo == 401) token = "";
      proximoPerfil = millis() + 12000;
    }
  }
}
}

void iniciarNuvem() {
  filaConfig = xQueueCreate(1, sizeof(Configuracao));
  filaLeituras = xQueueCreate(1, sizeof(Leitura));
  filaComandos = xQueueCreate(1, sizeof(ComandoFirebase));
  filaPerfil = xQueueCreate(1, sizeof(PedidoPerfil));
  if (!filaConfig || !filaLeituras || !filaComandos || !filaPerfil ||
      xTaskCreate(sincronizar, "aqua-firebase", 12288, nullptr, 1, nullptr) != pdPASS) {
    if (filaConfig) vQueueDelete(filaConfig);
    if (filaLeituras) vQueueDelete(filaLeituras);
    if (filaComandos) vQueueDelete(filaComandos);
    if (filaPerfil) vQueueDelete(filaPerfil);
    filaConfig = nullptr;
    filaLeituras = nullptr;
    filaComandos = nullptr;
    filaPerfil = nullptr;
    situacao = Situacao::ErroInterno;
    return;
  }
  gravaNaFlash = ajustes.begin("aqua-firebase", false);
  Configuracao cfg{};
  if (carregarConfiguracao(cfg)) {
    xQueueOverwrite(filaConfig, &cfg);
  }
}

bool comandoNuvem(const char *linha) {
  if (strncmp(linha, "NUVEM ", 6)) return false;
  const char *acao = linha + 6;
  if (!strcmp(acao, "ESTADO")) {
    Serial.printf("AQUA_NUVEM %s %d\n", textoSituacao(), ultimoHttp.load());
    return true;
  }
  if (!strncmp(acao, "HORA ", 5)) {
    char *fim = nullptr;
    const long long segundos = strtoll(acao + 5, &fim, 10);
    if (*fim || segundos < HORA_MINIMA || segundos > 4102444800LL) {
      Serial.println("AQUA_NUVEM ERRO hora");
      return true;
    }
    const timeval hora{time_t(segundos), 0};
    Serial.println(settimeofday(&hora, nullptr) == 0 ? "AQUA_NUVEM HORA OK" : "AQUA_NUVEM ERRO hora");
    return true;
  }
  if (!strcmp(acao, "REDE")) {
    Serial.printf("AQUA_REDE status=%d ip=%s dns=%s hora=%lld\n", int(WiFi.status()),
                  WiFi.localIP().toString().c_str(), WiFi.dnsIP().toString().c_str(),
                  static_cast<long long>(time(nullptr)));
    return true;
  }
  if (!gravaNaFlash || !filaConfig) {
    Serial.println("AQUA_NUVEM ERRO armazenamento");
    return true;
  }
  Configuracao cfg{};
  if (strcmp(acao, "LIMPAR") && !dadosConfiguracao(acao, cfg)) {
    Serial.println("AQUA_NUVEM ERRO configuracao");
    return true;
  }
  if (!gravarConfiguracao(cfg)) {
    Serial.println("AQUA_NUVEM ERRO gravacao");
    return true;
  }
  Serial.println("AQUA_NUVEM OK");
  return true;
}

void atualizarNuvem(const String &telemetria, const String &publica, bool rele, const char *id) {
  if (!filaLeituras || telemetria.length() >= TELEMETRIA_MAX || !publica.length() || publica.length() >= PUBLICA_MAX) return;
  Leitura leitura{};
  memcpy(leitura.json, telemetria.c_str(), telemetria.length() + 1);
  memcpy(leitura.publica, publica.c_str(), publica.length() + 1);
  strlcpy(leitura.comando, id, sizeof(leitura.comando));
  leitura.rele = rele;
  leitura.capturadaEm = millis();
  xQueueOverwrite(filaLeituras, &leitura);
}

bool receberComandoFirebase(ComandoFirebase &comando) {
  return filaComandos && xQueueReceive(filaComandos, &comando, 0) == pdPASS;
}

void publicarConfirmaFirebase() {
  publicacaoUrgente = true;
}

bool carregarConfigWifi(String &ssid) {
  Configuracao cfg{};
  if (!carregarConfiguracao(cfg)) return false;
  ssid = cfg.ssid;
  return true;
}

bool salvarConfigWifi(const String &ssid, const String &senha) {
  Configuracao cfg{};
  if (!carregarConfiguracao(cfg) || !ssid.length() || ssid.length() >= sizeof(cfg.ssid) ||
      (senha.length() && (senha.length() < 8 || senha.length() >= sizeof(cfg.senhaWifi)))) return false;
  ssid.toCharArray(cfg.ssid, sizeof(cfg.ssid));
  senha.toCharArray(cfg.senhaWifi, sizeof(cfg.senhaWifi));
  return gravarConfiguracao(cfg);
}

const char *estadoNuvem() { return textoSituacao(); }

bool receberPerfilFirebase(String &texto) {
  PedidoPerfil pedido{};
  if (!filaPerfil || xQueueReceive(filaPerfil, &pedido, 0) != pdPASS) return false;
  texto = pedido.json;
  return true;
}
