import { readFile, writeFile } from 'node:fs/promises';
import { randomBytes, randomUUID } from 'node:crypto';

const [arquivoConfig, banco, emailDono, arquivoPrivado = '../dispositivo-aquario.json'] = process.argv.slice(2);
if (!arquivoConfig || !/^[a-z\d-]+\.(?:firebaseio\.com|[a-z\d-]+\.firebasedatabase\.app)$/i.test(banco ?? '') ||
    !/^[a-z\d.+_-]+@[a-z\d.-]+\.[a-z]+$/i.test(emailDono ?? '')) {
  throw Error('Uso: node preparar.mjs <config-web.json> <host-banco> <email-proprietario> [arquivo-privado]');
}

const config = JSON.parse(await readFile(arquivoConfig, 'utf8'));
if (!config.apiKey || !config.appId || !config.authDomain || !config.projectId) throw Error('Configuração Web incompleta.');

let dispositivo;
try {
  dispositivo = JSON.parse(await readFile(arquivoPrivado, 'utf8'));
  if (dispositivo.banco !== banco || dispositivo.apiKey !== config.apiKey || !dispositivo.uid) {
    throw Error('O arquivo privado corresponde a outro projeto ou banco.');
  }
} catch (erro) {
  if (erro.code !== 'ENOENT') throw erro;
  const email = `esp32-${randomUUID()}@example.com`;
  const senhaDispositivo = randomBytes(30).toString('base64url');
  const endpoint = 'https://identitytoolkit.googleapis.com/v1/accounts:signUp?key=';
  const resp = await fetch(endpoint + encodeURIComponent(config.apiKey), {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({email, password: senhaDispositivo, returnSecureToken: true})
  });
  const dados = await resp.json();
  if (!resp.ok || !dados.localId) throw Error(`Firebase Auth recusou a criação do dispositivo: ${dados.error?.message ?? resp.status}`);
  dispositivo = {apiKey: config.apiKey, banco, email, senhaDispositivo, uid: dados.localId};
  await writeFile(arquivoPrivado, JSON.stringify(dispositivo, null, 2) + '\n', {mode: 0o600, flag: 'wx'});
}

const uid = dispositivo.uid;
if (!/^[a-z\d_-]{16,128}$/i.test(uid)) throw Error('UID do dispositivo inválido.');
const editor = process.env.AQUARIO_UID_EDITOR;
if (editor && !/^[a-z\d_-]{16,128}$/i.test(editor)) throw Error('UID do editor inválido.');
const google = `auth.token.email_verified == true && auth.token.email == '${emailDono.toLowerCase()}' && auth.token.firebase.sign_in_provider == 'google.com'`;
const contaEditor = editor ? ` || (auth.uid == '${editor}' && auth.token.firebase.sign_in_provider == 'password')` : '';
const dono = `auth != null && ((${google})${contaEditor})`;
const esp = `auth != null && auth.uid == '${uid}' && auth.token.firebase.sign_in_provider == 'password'`;
const exclusivo = nivel => `(${nivel}) && newData.exists()`;
const uuid = 'newData.isString() && newData.val().matches(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/)';
const horario = 'newData.isNumber() && newData.val() >= now - 30000 && newData.val() <= now + 3000';
const enumTexto = opcoes => `newData.isString() && (${opcoes.map(x => `newData.val() == '${x}'`).join(' || ')})`;
const faixa = () => ({'.validate': enumTexto(['sem-faixa', 'aguardando', 'baixo', 'alto', 'dentro'])});
const minutos = max => ({'.validate': `newData.isNumber() && newData.val() % 1 == 0 && newData.val() >= 0 && newData.val() <= ${max}`});
const camposCiclo = {cicloIntervalo: minutos(1440), cicloDuracao: minutos(1439)};
const cicloValido = "((!newData.hasChild('cicloIntervalo') && !newData.hasChild('cicloDuracao')) || (newData.hasChildren(['cicloIntervalo','cicloDuracao']) && ((newData.child('cicloIntervalo').val() == 0 && newData.child('cicloDuracao').val() == 0) || (newData.child('cicloIntervalo').val() >= 2 && newData.child('cicloDuracao').val() >= 1 && newData.child('cicloDuracao').val() < newData.child('cicloIntervalo').val()))))";
const leitura = {
  '.validate': "newData.hasChildren(['modoPh','alertaPh','alertaTemp','circulacao','atualizadoEm'])",
  atualizadoEm: {'.validate': horario},
  circulacao: {'.validate': 'newData.isBoolean()'},
  modoPh: {'.validate': enumTexto(['referencia', 'estimado', 'calibrado'])},
  alertaPh: faixa(),
  alertaTemp: faixa(),
  ph: {'.validate': 'newData.isNumber() && newData.val() >= 0 && newData.val() <= 14'},
  temp: {'.validate': 'newData.isNumber() && newData.val() >= -55 && newData.val() <= 125'},
  nome: {'.validate': 'newData.isString() && newData.val().length <= 96'},
  especie: {'.validate': 'newData.isString() && newData.val().length <= 96'},
  phMin: {'.validate': 'newData.isNumber() && newData.val() >= 0 && newData.val() <= 14'},
  phMax: {'.validate': 'newData.isNumber() && newData.val() >= 0 && newData.val() <= 14'},
  tempMin: {'.validate': 'newData.isNumber() && newData.val() >= -55 && newData.val() <= 125'},
  tempMax: {'.validate': 'newData.isNumber() && newData.val() >= -55 && newData.val() <= 125'},
  ultimoComando: {'.validate': uuid},
  perfilAplicado: {'.validate': uuid},
  ...camposCiclo,
  '$outro': {'.validate': false}
};
const leituraPublica = {
  '.validate': "newData.hasChildren(['modoPh','atualizadoEm'])",
  atualizadoEm: leitura.atualizadoEm,
  modoPh: leitura.modoPh,
  ph: leitura.ph,
  temp: leitura.temp,
  ...camposCiclo,
  '$outro': {'.validate': false}
};
const slotValido = "$slot.matches(/^(0|[1-9][0-9]{0,2}|1[0-9]{3}|200[0-9]|201[0-5])$/)";
const estadoPublico = "root.child('aquario/publico/estado')";
const novoComando = "newData.child('criadoEm').val() > data.child('criadoEm').val()";
const comandoResolvido = `(data.child('criadoEm').val() <= now - 60000 || ${estadoPublico}.child('ultimoComando').val() == data.child('id').val())`;
const regrasComando = `${estadoPublico}.child('circulacao').isBoolean() && (!${estadoPublico}.hasChild('cicloIntervalo') || ${estadoPublico}.child('cicloIntervalo').val() == 0) && ${estadoPublico}.child('atualizadoEm').val() >= now - 20000 && newData.child('ligar').val() != ${estadoPublico}.child('circulacao').val() && (!data.exists() || (${novoComando} && ${comandoResolvido}))`;
const pares = (campo) => `((!newData.hasChild('${campo}Min') && !newData.hasChild('${campo}Max')) || (newData.hasChildren(['${campo}Min','${campo}Max']) && newData.child('${campo}Min').val() < newData.child('${campo}Max').val()))`;
const regras = {rules: {
  '.read': false,
  '.write': false,
  aquario: {
    estado: {'.read': dono, '.write': exclusivo(esp), ...leitura},
    historico: {
      '.read': dono,
      '.indexOn': ['atualizadoEm'],
      '$slot': {
        '.write': exclusivo(`(${esp}) && ${slotValido}`),
        ...leitura
      }
    },
    publico: {
      estado: {'.read': true, '.write': exclusivo(esp), ...leituraPublica,
        circulacao: leitura.circulacao, ultimoComando: leitura.ultimoComando},
      historico: {
        '.read': true,
        '.indexOn': ['atualizadoEm'],
        '$slot': {'.write': exclusivo(`(${esp}) && ${slotValido}`), ...leituraPublica}
      }
    },
    comando: {
      '.read': true,
      '.write': exclusivo(regrasComando),
      '.validate': "newData.hasChildren(['id','ligar','criadoEm'])",
      id: {'.validate': uuid},
      ligar: {'.validate': 'newData.isBoolean()'},
      criadoEm: {'.validate': horario},
      '$outro': {'.validate': false}
    },
    configuracao: {
      '.read': `(${esp}) || (${dono})`,
      '.write': exclusivo(`(${dono}) && (!data.exists() || newData.child('criadoEm').val() > data.child('criadoEm').val())`),
      '.validate': `newData.hasChildren(['id','criadoEm','nome','especie']) && ${pares('ph')} && ${pares('temp')} && ${cicloValido}`,
      id: {'.validate': uuid},
      criadoEm: {'.validate': horario},
      nome: leitura.nome, especie: leitura.especie,
      phMin: leitura.phMin, phMax: leitura.phMax, tempMin: leitura.tempMin, tempMax: leitura.tempMax,
      ...camposCiclo,
      '$outro': {'.validate': false}
    }
  }
}};

await writeFile('database.rules.json', JSON.stringify(regras, null, 2) + '\n');
const {apiKey, appId, authDomain, projectId} = config;
await writeFile('public/config.json', JSON.stringify({apiKey, appId, authDomain, projectId, databaseURL: `https://${banco}`}, null, 2) + '\n');
console.log('Configuração pública e regras geradas. A credencial do ESP32 foi salva separadamente.');
