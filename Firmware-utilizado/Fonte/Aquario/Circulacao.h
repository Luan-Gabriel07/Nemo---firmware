#pragma once

#include <stdint.h>

struct CicloCirculacao {
  uint16_t intervalo = 0;
  uint16_t duracao = 0;

  static bool valido(int intervalo, int duracao) {
    return (intervalo == 0 && duracao == 0) ||
           (intervalo >= 2 && intervalo <= 1440 && duracao >= 1 && duracao < intervalo);
  }

  bool ativo() const { return intervalo != 0; }
};

class TemporizadorCirculacao {
 public:
  void iniciar(uint32_t agora) { inicio = agora; primeiro = true; }

  bool ligado(CicloCirculacao ciclo, uint32_t agora) {
    if (!ciclo.ativo()) return false;
    const uint32_t periodo = uint32_t(ciclo.intervalo) * 60000;
    const uint32_t decorrido = agora - inicio;
    if (decorrido >= periodo) {
      inicio += periodo * (decorrido / periodo);
      primeiro = false;
    }
    return !primeiro && agora - inicio < uint32_t(ciclo.duracao) * 60000;
  }

 private:
  uint32_t inicio = 0;
  bool primeiro = true;
};
