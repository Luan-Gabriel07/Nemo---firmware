#pragma once

#include <Arduino.h>

struct ComandoFirebase {
  char id[37];
  bool ligar;
};

void iniciarNuvem();
bool comandoNuvem(const char *linha);
void atualizarNuvem(const String &telemetria, const String &publica, bool rele, const char *id);
bool receberComandoFirebase(ComandoFirebase &comando);
void publicarConfirmaFirebase();
bool carregarConfigWifi(String &ssid);
bool salvarConfigWifi(const String &ssid, const String &senha);
const char *estadoNuvem();
bool receberPerfilFirebase(String &pedido);
