import { initializeApp } from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js';
import { getAuth, GoogleAuthProvider, onAuthStateChanged, signInWithEmailAndPassword, signInWithPopup, signOut } from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js';
import { getDatabase, onValue, orderByChild, query, ref, set, startAt } from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-database.js';

const $ = id => document.getElementById(id);
const texto = (id, valor) => { if ($(id).textContent !== valor) $(id).textContent = valor; };
const fmt = casas => new Intl.NumberFormat('pt-BR', {minimumFractionDigits: casas, maximumFractionDigits: casas});
const dataHora = new Intl.DateTimeFormat('pt-BR', {day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit'});
const horaLeitura = new Intl.DateTimeFormat('pt-BR', {hour: '2-digit', minute: '2-digit', second: '2-digit'});
const numero = (valor, casas, unidade = '') => Number.isFinite(valor) ? fmt(casas).format(valor) + unidade : '—';
const modo = {referencia: 'Aguardando calibração', estimado: 'Estimado com referência de pH 7', calibrado: 'Calibrado em dois pontos'};
const faixa = {baixo: 'abaixo da faixa', alto: 'acima da faixa'};
const segundo = 1000, dia = 86400 * segundo, validade = 60 * segundo;
const prazoLeitura = 20 * segundo;
let auth, db, leituraPublica = null, leitura = null, comando = null, amostras = [], estadoHistorico = 'carregando';
let conectado = false, diferencaHora = 0, permitido = false, enviando = false, erroEnvio = '';
let visitante = true, acessando = false, erroLeitura = false;
let prazoPainel, alvoEnviando;
let soltar = [], soltarHistorico = () => {};
let projeto, pedidoPerfil, editandoPerfil = false, salvandoPerfil = false, erroPerfil = '';
const camposPerfil = ['nome', 'especie', 'phMin', 'phMax', 'tempMin', 'tempMax'];

const agoraServidor = () => Date.now() + diferencaHora;
const atual = () => conectado && typeof leituraPublica?.circulacao === 'boolean' && agoraServidor() - leituraPublica.atualizadoEm <= prazoLeitura;
const suportaCiclo = () => Number.isInteger(leituraPublica?.cicloIntervalo);
const cicloAtivo = () => leituraPublica?.cicloIntervalo > 0;
const pendente = () => comando && comando.id !== leituraPublica?.ultimoComando &&
  agoraServidor() - comando.criadoEm < validade;

function acompanharPrazos(publico) {
  clearTimeout(prazoPainel);
  const agora = agoraServidor();
  const prazos = [];
  if (conectado && publico?.atualizadoEm + prazoLeitura >= agora) {
    prazos.push(publico.atualizadoEm + prazoLeitura + 1);
  }
  if (conectado && pendente()) prazos.push(comando.criadoEm + validade);
  if (prazos.length) prazoPainel = setTimeout(atualizar, Math.max(1, Math.min(...prazos) - agora));
}

function atualizarPerfil() {
  $('salvarPerfil').disabled = !permitido || !conectado || salvandoPerfil;
  $('cicloCampos').hidden = !suportaCiclo();
  const form = $('perfilForm').elements;
  if (!editandoPerfil && permitido) {
    const origem = pedidoPerfil && pedidoPerfil.id !== leitura?.perfilAplicado ? pedidoPerfil : leitura;
    for (const campo of camposPerfil) form[campo].value = origem?.[campo] ?? '';
    const intervalo = origem?.cicloIntervalo ?? leituraPublica?.cicloIntervalo;
    const duracao = origem?.cicloDuracao ?? leituraPublica?.cicloDuracao;
    form.cicloAtivo.checked = intervalo > 0;
    form.cicloIntervalo.value = intervalo > 0 ? intervalo : 30;
    form.cicloDuracao.value = duracao > 0 ? duracao : 5;
  }
  form.cicloIntervalo.disabled = form.cicloDuracao.disabled = !form.cicloAtivo.checked;
  if (erroPerfil) texto('perfilInfo', erroPerfil);
  else if (salvandoPerfil) texto('perfilInfo', 'Salvando…');
  else if (pedidoPerfil) texto('perfilInfo', pedidoPerfil.id === leitura?.perfilAplicado ? 'Perfil aplicado no ESP32.' : 'Perfil salvo. Aguardando o ESP32 aplicar.');
  else texto('perfilInfo', '');
}

function atualizar() {
  const publico = leituraPublica || leitura;
  const online = Boolean(conectado && publico && agoraServidor() - publico.atualizadoEm <= prazoLeitura);
  const controleOnline = Boolean(atual());
  $('conexao').dataset.estado = online ? 'online' : 'offline';
  if (erroLeitura && !publico) texto('conexao', 'As leituras públicas estão indisponíveis.');
  else if (!conectado) texto('conexao', 'Conexão com o Firebase indisponível.');
  else if (!publico) texto('conexao', 'Aguardando a primeira leitura do ESP32.');
  else texto('conexao', online ? 'ESP32 online.' : 'ESP32 offline.');
  texto('horarioLeitura', publico ? (online
    ? `Última leitura às ${horaLeitura.format(publico.atualizadoEm)}.`
    : `Última leitura em ${dataHora.format(publico.atualizadoEm)}.`) : '');
  texto('titulo', leitura?.nome ? 'Aquário de ' + leitura.nome : 'Aquário');
  texto('especie', leitura?.especie || 'Monitoramento da água');
  texto('ph', numero(publico?.ph, 2));
  texto('temp', numero(publico?.temp, 4, ' °C'));
  texto('modoPh', publico && !Number.isFinite(publico.ph) ? 'Leitura de pH indisponível' : modo[publico?.modoPh] || '');
  texto('estadoTemperatura', publico && !Number.isFinite(publico.temp) ? 'Leitura de temperatura indisponível' : '');
  const releDisponivel = typeof leituraPublica?.circulacao === 'boolean';
  texto('rele', releDisponivel ? `Relé ${leituraPublica.circulacao ? 'ligado' : 'desligado'}${controleOnline ? '.' : ' na última leitura.'}` : 'Aguardando o ESP32.');
  texto('estadoCiclo', cicloAtivo()
    ? `Automático · ${leituraPublica.cicloDuracao} min ligado a cada ${leituraPublica.cicloIntervalo} min`
    : releDisponivel ? 'Modo manual' : '');
  $('editor').hidden = $('configLocal').hidden = !permitido;
  $('login').hidden = permitido;
  $('loginForm').hidden = !visitante;
  $('acessoInfo').hidden = visitante || permitido;
  texto('acessoInfo', acessando ? 'Verificando acesso ao controle…' : 'Esta conta Google tem acesso apenas às leituras públicas.');

  const avisos = [];
  if (leitura && faixa[leitura.alertaPh]) avisos.push('pH ' + faixa[leitura.alertaPh]);
  if (leitura && faixa[leitura.alertaTemp]) avisos.push('temperatura ' + faixa[leitura.alertaTemp]);
  $('alertas').hidden = !avisos.length;
  texto('alertas', avisos.length ? `${online ? 'Alerta' : 'Última leitura'} · ${avisos.join(' e ')}.` : '');

  const esperandoConfirmacao = Boolean(pendente());
  const bloqueado = !controleOnline || cicloAtivo() || enviando || esperandoConfirmacao;
  const chave = $('chaveCirculacao');
  chave.disabled = bloqueado;
  chave.setAttribute('aria-checked', String(controleOnline && leituraPublica.circulacao));
  chave.dataset.disponivel = String(controleOnline);
  const alvo = cicloAtivo() ? undefined : enviando ? alvoEnviando : esperandoConfirmacao ? comando.ligar : undefined;
  texto('rotuloChave', !controleOnline ? 'Sem sinal' : alvo === true ? 'Ligando…' :
    alvo === false ? 'Desligando…' : leituraPublica.circulacao ? 'Ligada' : 'Desligada');
  if (!controleOnline) texto('retorno', releDisponivel ? 'Aguardando um novo estado do relé.' : '');
  else if (cicloAtivo()) texto('retorno', 'Edite o ciclo nas configurações para voltar ao controle manual.');
  else if (erroEnvio) texto('retorno', erroEnvio);
  else if (enviando) texto('retorno', 'Enviando comando…');
  else if (comando?.id && comando.id === leituraPublica?.ultimoComando) {
    texto('retorno', 'Comando confirmado pelo ESP32.');
  }
  else if (pendente()) texto('retorno', 'Aguardando confirmação do ESP32…');
  else if (comando) texto('retorno', 'Comando expirado sem confirmação.');
  else texto('retorno', '');
  atualizarPerfil();
  acompanharPrazos(publico);
}

function semAcesso() {
  permitido = acessando = false;
  leitura = pedidoPerfil = null;
  atualizar();
}

async function comandar(ligar) {
  if (!atual() || cicloAtivo() || pendente() || enviando || leituraPublica.circulacao === ligar) return;
  const novo = {id: crypto.randomUUID(), ligar, criadoEm: agoraServidor()};
  enviando = true;
  alvoEnviando = ligar;
  erroEnvio = '';
  atualizar();
  try {
    await set(ref(db, 'aquario/comando'), novo);
  } catch {
    erroEnvio = 'O comando não foi aceito. Aguarde o status atualizar e tente novamente.';
  } finally {
    enviando = false;
    alvoEnviando = undefined;
    atualizar();
  }
}

async function salvarPerfil(evento) {
  evento.preventDefault();
  if (!permitido || !conectado || salvandoPerfil) return;
  const campos = new FormData(evento.currentTarget);
  const pedido = {id: crypto.randomUUID(), criadoEm: agoraServidor(),
    nome: String(campos.get('nome')).trim(), especie: String(campos.get('especie')).trim()};
  if ([pedido.nome, pedido.especie].some(x => new TextEncoder().encode(x).length > 96 || /[\x00-\x1f\x7f]/.test(x))) {
    erroPerfil = 'Use nomes curtos em uma linha.';
    atualizarPerfil();
    return;
  }
  for (const [tipo, descricao] of [['ph', 'pH'], ['temp', 'temperatura']]) {
    const min = campos.get(tipo + 'Min'), max = campos.get(tipo + 'Max');
    if (min === '' && max === '') continue;
    if (min === '' || max === '' || !Number.isFinite(Number(min)) || !Number.isFinite(Number(max)) || Number(min) >= Number(max)) {
      erroPerfil = `Preencha os dois limites de ${descricao}, com o mínimo menor que o máximo.`;
      atualizarPerfil();
      return;
    }
    pedido[tipo + 'Min'] = Number(min);
    pedido[tipo + 'Max'] = Number(max);
  }
  if (suportaCiclo()) {
    const ativo = campos.get('cicloAtivo');
    const intervalo = ativo ? Number(campos.get('cicloIntervalo')) : 0;
    const duracao = ativo ? Number(campos.get('cicloDuracao')) : 0;
    if (ativo && (!Number.isInteger(intervalo) || !Number.isInteger(duracao) ||
        intervalo < 2 || intervalo > 1440 || duracao < 1 || duracao >= intervalo)) {
      erroPerfil = 'Use um intervalo de 2 a 1440 minutos e um tempo ligado menor que o intervalo.';
      atualizarPerfil();
      return;
    }
    pedido.cicloIntervalo = intervalo;
    pedido.cicloDuracao = duracao;
  }
  erroPerfil = '';
  salvandoPerfil = true;
  atualizarPerfil();
  try {
    await set(ref(db, 'aquario/configuracao'), pedido);
    editandoPerfil = false;
  } catch {
    erroPerfil = 'O perfil não foi salvo. Confira a conexão e tente novamente.';
  } finally {
    salvandoPerfil = false;
    atualizarPerfil();
  }
}

function grafico(id, chave, casas) {
  const canvas = $(id);
  const mensagem = $(id + 'Estado');
  const pontos = amostras.filter(x => Number.isFinite(x[chave]));
  canvas.hidden = pontos.length === 0;
  mensagem.hidden = !canvas.hidden;
  if (canvas.hidden) {
    texto(id + 'Estado', estadoHistorico === 'carregando' ? 'Carregando amostras…' :
      estadoHistorico === 'erro' ? 'Histórico indisponível.' : 'Sem leituras válidas no período.');
    return;
  }
  const dpr = Math.min(2, devicePixelRatio || 1);
  const largura = Math.round(canvas.clientWidth), altura = Math.round(canvas.clientHeight);
  if (!largura || !altura) return;
  canvas.width = largura * dpr;
  canvas.height = altura * dpr;
  const ctx = canvas.getContext('2d');
  const tema = getComputedStyle(canvas);
  const cor = chave === 'ph' ? '--acao' : '--temperatura';
  const valores = pontos.map(x => x[chave]);
  const min = Math.min(...valores), max = Math.max(...valores);
  const centro = (min + max) / 2;
  const amplitude = Math.max((max - min) / 2, chave === 'ph' ? .02 : .1);
  const maior = centro + amplitude, menor = centro - amplitude;
  const series = [maior, centro, menor];
  canvas.setAttribute('aria-label', `${chave === 'ph' ? 'Gráfico de pH' : 'Gráfico de temperatura'}; mínimo ${numero(min, casas)}, máximo ${numero(max, casas)}`);
  ctx.scale(dpr, dpr);
  ctx.font = '12px "Segoe UI", system-ui';
  ctx.fillStyle = tema.getPropertyValue('--suave').trim();
  ctx.strokeStyle = tema.getPropertyValue('--borda').trim();
  const margem = Math.ceil(Math.max(...series.map(v => ctx.measureText(numero(v, casas)).width))) + 10;
  const direita = largura - 4, topo = 12, fundo = altura - 26;
  const dias = Number($('periodo').value), fim = agoraServidor(), inicio = fim - dias * dia;
  const formato = new Intl.DateTimeFormat('pt-BR', dias === 1 ? {hour: '2-digit', minute: '2-digit'} : {day: '2-digit', month: '2-digit'});
  ctx.beginPath();
  for (let i = 0; i < series.length; i++) {
    const y = topo + i * (fundo - topo) / (series.length - 1);
    ctx.fillText(numero(series[i], casas), 0, y + 4);
    ctx.moveTo(margem, y);
    ctx.lineTo(direita, y);
  }
  ctx.stroke();
  for (const [fator, alinhamento] of [[0, 'left'], [.5, 'center'], [1, 'right']]) {
    ctx.textAlign = alinhamento;
    const data = inicio + fator * (fim - inicio);
    const rotulo = dias === 1 && fator !== .5 ? dataHora.format(data).replace(',', '') : formato.format(data);
    ctx.fillText(rotulo, margem + fator * (direita - margem), altura - 6);
  }
  ctx.strokeStyle = tema.getPropertyValue(cor).trim();
  ctx.fillStyle = ctx.strokeStyle;
  ctx.lineWidth = 1.8;
  ctx.lineJoin = 'round';
  const plotados = [];
  ctx.beginPath();
  let anterior = 0;
  for (const x of amostras) {
    const v = x[chave];
    if (!Number.isFinite(v)) { anterior = 0; continue; }
    const px = margem + Math.max(0, Math.min(1, (x.atualizadoEm - inicio) / (fim - inicio))) * (direita - margem);
    const py = topo + (maior - v) / (maior - menor) * (fundo - topo);
    const ligado = Boolean(anterior && x.atualizadoEm - anterior < 10 * 60 * segundo);
    if (ligado) ctx.lineTo(px, py);
    else ctx.moveTo(px, py);
    plotados.push({px, py, ligado});
    anterior = x.atualizadoEm;
  }
  ctx.stroke();
  for (const [i, {px, py, ligado}] of plotados.entries()) {
    if ((!ligado && !plotados[i + 1]?.ligado) || i === plotados.length - 1) {
      ctx.beginPath();
      ctx.arc(px, py, 2.5, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

function mostrarAmostras() {
  texto('historicoInfo', estadoHistorico === 'carregando' ? 'Carregando histórico…' :
    estadoHistorico === 'erro' ? 'O histórico está indisponível.' :
      amostras.length ? `${amostras.length} ${amostras.length === 1 ? 'amostra' : 'amostras'} no período.` : 'Sem amostras neste período.');
  $('amostras').closest('details').hidden = !amostras.length;
  $('amostras').replaceChildren(...amostras.slice(-20).reverse().map(x => {
    const tr = document.createElement('tr');
    for (const valor of [dataHora.format(x.atualizadoEm), numero(x.ph, 2), numero(x.temp, 4, ' °C')]) {
      tr.insertCell().textContent = valor;
    }
    return tr;
  }));
  grafico('graficoPh', 'ph', 2);
  grafico('graficoTemp', 'temp', 2);
}

function acompanharHistorico() {
  soltarHistorico();
  estadoHistorico = 'carregando';
  amostras = [];
  mostrarAmostras();
  if (!db) return;
  const historico = query(ref(db, 'aquario/publico/historico'), orderByChild('atualizadoEm'), startAt(agoraServidor() - Number($('periodo').value) * dia));
  soltarHistorico = onValue(historico, snapshot => {
    estadoHistorico = 'pronto';
    amostras = [];
    const inicio = agoraServidor() - Number($('periodo').value) * dia;
    snapshot.forEach(filho => {
      const amostra = filho.val();
      if (Number.isFinite(amostra?.atualizadoEm) && amostra.atualizadoEm >= inicio) amostras.push(amostra);
    });
    mostrarAmostras();
  }, () => {
    estadoHistorico = 'erro';
    mostrarAmostras();
  });
}

function acompanharConta(usuario) {
  for (const cancelar of soltar) cancelar();
  soltar = [];
  leitura = pedidoPerfil = null;
  editandoPerfil = salvandoPerfil = false;
  erroPerfil = '';
  permitido = false;
  visitante = !usuario;
  acessando = Boolean(usuario);
  $('sair').hidden = !usuario;
  if (!usuario) { atualizar(); return; }
  soltar.push(onValue(ref(db, 'aquario/estado'), s => {
    permitido = true;
    acessando = false;
    leitura = s.val();
    atualizar();
  }, semAcesso));
  soltar.push(onValue(ref(db, 'aquario/configuracao'), s => { pedidoPerfil = s.val(); atualizarPerfil(); }, semAcesso));
  atualizar();
}

$('chaveCirculacao').onclick = () => comandar(!leituraPublica?.circulacao);
$('sair').onclick = () => { texto('loginInfo', ''); void signOut(auth); };
$('perfilForm').onsubmit = salvarPerfil;
$('perfilForm').oninput = () => { editandoPerfil = true; atualizarPerfil(); };
$('periodo').onchange = acompanharHistorico;
window.addEventListener('resize', () => { grafico('graficoPh', 'ph', 2); grafico('graficoTemp', 'temp', 2); });
document.addEventListener('visibilitychange', () => { if (!document.hidden) atualizar(); });

try {
  const resposta = await fetch('/config.json', {cache: 'no-store'});
  if (!resposta.ok) throw Error('Configuração ausente');
  const configuracao = await resposta.json();
  projeto = configuracao.projectId;
  const app = initializeApp(configuracao);
  auth = getAuth(app);
  db = getDatabase(app);
  onValue(ref(db, '.info/connected'), s => { conectado = s.val() === true; atualizar(); });
  onValue(ref(db, '.info/serverTimeOffset'), s => { diferencaHora = Number(s.val()) || 0; atualizar(); });
  onValue(ref(db, 'aquario/publico/estado'), s => {
    erroLeitura = false;
    leituraPublica = s.val();
    atualizar();
  }, () => { erroLeitura = true; atualizar(); });
  onValue(ref(db, 'aquario/comando'), s => {
    if (comando?.id !== s.val()?.id) erroEnvio = '';
    comando = s.val();
    atualizar();
  });
  acompanharHistorico();
  $('entrar').disabled = false;
  $('google').disabled = false;
  texto('loginInfo', '');
  $('loginForm').onsubmit = async evento => {
    evento.preventDefault();
    const formulario = evento.currentTarget;
    const dados = new FormData(formulario);
    $('entrar').disabled = true;
    texto('loginInfo', 'Entrando…');
    try {
      if (String(dados.get('usuario')).trim().toLowerCase() !== 'nemo') throw Error('Usuário desconhecido');
      await signInWithEmailAndPassword(auth, `nemo@${projeto}.example.com`, String(dados.get('senha')));
      formulario.reset();
      texto('loginInfo', '');
    } catch {
      texto('loginInfo', 'Confira o usuário e a senha.');
    } finally {
      $('entrar').disabled = false;
    }
  };
  $('google').onclick = async () => {
    $('google').disabled = true;
    $('entrar').disabled = true;
    texto('loginInfo', 'Aguardando o login do Google…');
    try {
      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({prompt: 'select_account'});
      await signInWithPopup(auth, provider);
      texto('loginInfo', '');
    } catch (erro) {
      texto('loginInfo', erro.code === 'auth/popup-blocked' ? 'Permita a abertura da janela de login e tente novamente.' : 'O login não foi concluído. Tente entrar novamente.');
    } finally {
      $('google').disabled = false;
    }
  };
  onAuthStateChanged(auth, acompanharConta);
  document.documentElement.setAttribute('data-painel-iniciado', '');
  $('tentarNovamente').hidden = true;
} catch {
  document.documentElement.setAttribute('data-painel-iniciado', '');
  texto('conexao', 'Não foi possível carregar a conexão com o Firebase.');
  texto('loginInfo', 'Login para editar o perfil indisponível.');
  $('tentarNovamente').hidden = false;
}
