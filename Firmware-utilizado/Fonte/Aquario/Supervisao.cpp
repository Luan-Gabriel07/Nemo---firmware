#include "Supervisao.h"

#include <Arduino.h>
#include <esp_system.h>
#include <esp_timer.h>
#include <atomic>

namespace {
std::atomic<uint32_t> ultimoLoop{0}, ultimaRede{0};
std::atomic<bool> redeIniciada{false};

void conferir(void *) {
  const uint32_t leitura = ultimoLoop.load();
  const bool vigiarRede = redeIniciada.load();
  const uint32_t rede = ultimaRede.load();
  const uint32_t agora = millis();
  if (agora - leitura > 20000 || (vigiarRede && agora - rede > 65000)) esp_restart();
}
}

void iniciarSupervisao() {
  registrarLoop();
  const esp_timer_create_args_t args = {
    .callback = conferir,
    .name = "vigia-aquario"
  };
  esp_timer_handle_t timer;
  if (esp_timer_create(&args, &timer) == ESP_OK) esp_timer_start_periodic(timer, 1000000);
}

void registrarLoop() { ultimoLoop.store(millis()); }

void registrarRede() {
  ultimaRede.store(millis());
  redeIniciada.store(true);
}
