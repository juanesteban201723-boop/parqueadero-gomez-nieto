/**
 * Gómez Nieto · Informes semanales por correo (Google Apps Script)
 *
 * Todos los viernes en la noche (entre 11 p. m. y medianoche) lee los datos de la app y envía dos PDF:
 *   1. Informe para la Secretaría de Tránsito
 *   2. Informe de pago a operadores de grúa
 * La semana va de sábado a viernes. Solo LEE los datos: no cambia nada en la app.
 *
 * Para dejarlo funcionando se ejecuta UNA vez la función "activar". Llega un correo de prueba enseguida.
 * Para apagarlo se ejecuta "desactivar".
 *
 * Debe usarse con la cuenta de Google dueña del proyecto de Firebase "gomez-nieto".
 * El cálculo es el mismo de calcularCostos() en index.html: si cambia allá, hay que cambiarlo aquí.
 */
var PROYECTO = 'gomez-nieto';
var DESTINATARIOS = ''; // vacío = llega a la cuenta que lo activó. Varios: 'uno@correo.com, dos@correo.com'
var PCT_SECRETARIA = 0.10, PCT_TERCEROS = 0.20;
var EMPRESAS = { gomeznieto1: 'Gómez Nieto', operadorgrua1: 'Operador Grúa' };
var DIA = 86400000, HORAS_COLOMBIA = 5 * 3600000; // Colombia es UTC-5 todo el año

function activar() {
  desactivar();
  ScriptApp.newTrigger('enviarInformeSemanal').timeBased().onWeekDay(ScriptApp.WeekDay.FRIDAY).atHour(23).create();
  enviar_(new Date(), true);
}

function desactivar() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'enviarInformeSemanal') ScriptApp.deleteTrigger(t);
  });
}

function enviarInformeSemanal() {
  try {
    // Se restan 6 horas: si Google se demora y corre pasada la medianoche, sigue siendo la semana del viernes
    enviar_(new Date(Date.now() - 6 * 3600000), false);
  } catch (e) {
    MailApp.sendEmail(destinatarios_(), '⚠ No se pudo generar el informe semanal — Gómez Nieto',
      'El informe automático de esta semana falló. Puedes descargarlo desde la app, en Informes.\n\nDetalle: ' + e.message);
    throw e;
  }
}

function destinatarios_() { return DESTINATARIOS || Session.getEffectiveUser().getEmail(); }

function enviar_(fecha, esPrueba) {
  var inf = armarInforme(leerVehiculos_(), leerTarifas_(), semanaDe(fecha));
  var sufijo = inf.hasta.replace(/\//g, '-');
  MailApp.sendEmail({
    to: destinatarios_(),
    subject: (esPrueba ? '[Prueba] ' : '') + 'Informes semanales Gómez Nieto — ' + inf.desde + ' al ' + inf.hasta,
    name: 'Gómez Nieto Parqueadero y Grúas',
    htmlBody: (esPrueba ? '<p><b>Este es un correo de prueba</b> con lo que va de la semana. El automático llega los viernes en la noche.</p>' : '') + htmlResumen(inf),
    attachments: [
      pdf_(htmlSecretaria(inf), 'informe_secretaria_' + sufijo + '.pdf'),
      pdf_(htmlOperadores(inf), 'pago_operadores_' + sufijo + '.pdf')
    ]
  });
}

function pdf_(html, nombre) {
  return Utilities.newBlob(html, 'text/html', 'informe.html').getAs('application/pdf').setName(nombre);
}

/* ---------- Lectura de la base de datos (solo lectura) ---------- */
function pedir_(ruta) {
  var r = UrlFetchApp.fetch('https://firestore.googleapis.com/v1/projects/' + PROYECTO + '/databases/(default)/documents/' + ruta, {
    headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken(), 'x-goog-user-project': PROYECTO },
    muteHttpExceptions: true
  });
  if (r.getResponseCode() !== 200) throw new Error('La base de datos respondió ' + r.getResponseCode() + ': ' + r.getContentText().slice(0, 400));
  return JSON.parse(r.getContentText());
}

function leerVehiculos_() {
  // Se piden solo estos campos: las fotos no se descargan
  var campos = ['placa', 'numeroInventario', 'tipoId', 'motivo', 'operadorId', 'conductorNombre', 'traidoPor', 'gruaFecha', 'patioFecha',
    'salidaFecha', 'estado', 'descPctParqueo', 'descPctGrua', 'tarifaParqueo', 'tarifaGrua', 'liquidado'];
  var mascara = campos.map(function (c) { return '&mask.fieldPaths=' + c; }).join('');
  var lista = [], pagina = '';
  do {
    var r = pedir_('vehiculos?pageSize=300' + mascara + (pagina ? '&pageToken=' + encodeURIComponent(pagina) : ''));
    (r.documents || []).forEach(function (d) { lista.push(campos_(d)); });
    pagina = r.nextPageToken || '';
  } while (pagina);
  return lista;
}

function leerTarifas_() {
  var lista = campos_(pedir_('config/tarifas')).lista || [], porId = {};
  lista.forEach(function (t) { porId[t.id] = t; });
  return porId;
}

function campos_(doc) { return valor_({ mapValue: { fields: doc.fields || {} } }); }
function valor_(v) {
  if ('mapValue' in v) { var o = {}, f = v.mapValue.fields || {}; Object.keys(f).forEach(function (k) { o[k] = valor_(f[k]); }); return o; }
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(valor_);
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return Number(v.doubleValue);
  if ('stringValue' in v) return v.stringValue;
  if ('booleanValue' in v) return v.booleanValue;
  return null;
}

/* ---------- Fechas en hora de Colombia ---------- */
function instante(texto) { // las fechas viejas vienen sin zona horaria: son hora de Colombia
  return texto ? Date.parse(/(Z|[+-]\d\d:\d\d)$/.test(texto) ? texto : texto + '-05:00') : NaN;
}
function diaColombia(ms) { return Math.floor((ms - HORAS_COLOMBIA) / DIA); }
function fechaTxt(ms, conHora) {
  var d = new Date(ms - HORAS_COLOMBIA), p = function (n) { return ('0' + n).slice(-2); };
  return p(d.getUTCDate()) + '/' + p(d.getUTCMonth() + 1) + '/' + d.getUTCFullYear() + (conHora ? ' ' + p(d.getUTCHours()) + ':' + p(d.getUTCMinutes()) : '');
}
function semanaDe(fecha) {
  var dia = diaColombia(fecha.getTime()), desdeSabado = (new Date(dia * DIA).getUTCDay() + 1) % 7;
  var inicio = (dia - desdeSabado) * DIA + HORAS_COLOMBIA;
  return { inicio: inicio, fin: inicio + 7 * DIA };
}

/* ---------- Cálculo ---------- */
function costos(v, tarifas) {
  var t = tarifas[v.tipoId] || { parqueo: 0, grua: 0 }, congelada = v.tarifaParqueo != null;
  var dias = Math.max(1, diaColombia(instante(v.salidaFecha)) - diaColombia(instante(v.patioFecha)) + 1);
  if (!v.patioFecha) dias = 0;
  var pct = function (n) { return 1 - Math.min(Math.max(Number(n) || 0, 0), 100) / 100; };
  var parqueo = (congelada ? v.tarifaParqueo : t.parqueo) * dias * pct(v.descPctParqueo);
  var grua = v.operadorId ? (congelada ? (v.tarifaGrua || 0) : t.grua) * pct(v.descPctGrua) : 0;
  var total = parqueo + grua;
  if (v.motivo === 'accidente') return { grua: grua, total: total, secretaria: 0, terceros: 0, gruaNeta: grua, parqueoNeto: parqueo };
  var factor = (1 - PCT_SECRETARIA) * (1 - PCT_TERCEROS);
  return { grua: grua, total: total, secretaria: total * PCT_SECRETARIA, terceros: total * (1 - PCT_SECRETARIA) * PCT_TERCEROS, gruaNeta: grua * factor, parqueoNeto: parqueo * factor };
}

function armarInforme(vehiculos, tarifas, semana) {
  var dentro = function (campo) {
    return function (v) { var f = instante(v[campo]); return f >= semana.inicio && f < semana.fin; };
  };
  var por = function (campo) { return function (a, b) { return instante(a[campo]) - instante(b[campo]); }; };
  var fila = function (campo) {
    return function (v) {
      return { numero: v.numeroInventario == null ? '—' : v.numeroInventario, placa: v.placa, tipo: (tarifas[v.tipoId] || {}).nombre || '—',
        motivo: v.motivo === 'accidente' ? 'Accidente' : 'Comparendo', fecha: fechaTxt(instante(v[campo]), true),
        quien: v.conductorNombre ? v.conductorNombre + (EMPRESAS[v.operadorId] ? ' (' + EMPRESAS[v.operadorId] + ')' : '') : (EMPRESAS[v.operadorId] || (v.traidoPor ? 'Traído por: ' + v.traidoPor : '—')),
        operadorId: v.operadorId, costos: campo === 'salidaFecha' ? costos(v, tarifas) : null };
    };
  };
  var salidas = vehiculos.filter(dentro('salidaFecha')).sort(por('salidaFecha')).map(fila('salidaFecha'));
  var suma = function (k) { return salidas.reduce(function (s, f) { return s + f.costos[k]; }, 0); };
  var operadores = {};
  salidas.forEach(function (f) { if (f.operadorId) (operadores[f.operadorId] = operadores[f.operadorId] || []).push(f); });
  return {
    desde: fechaTxt(semana.inicio), hasta: fechaTxt(semana.fin - 1),
    ingresos: vehiculos.filter(dentro('gruaFecha')).sort(por('gruaFecha')).map(fila('gruaFecha')),
    salidas: salidas, operadores: operadores,
    enPatio: vehiculos.filter(function (v) { return v.estado === 'patio'; }).length,
    total: suma('total'), secretaria: suma('secretaria'), terceros: suma('terceros'), gruaNeta: suma('gruaNeta'), parqueoNeto: suma('parqueoNeto')
  };
}

/* ---------- Presentación ---------- */
function pesos(n) { return '$' + String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '.'); }
function esc(x) { return String(x == null ? '' : x).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
function tabla(titulos, filas, vacio) {
  if (!filas.length) return '<p style="color:#777"><i>' + vacio + '</i></p>';
  var celda = 'padding:6px;border:1px solid #ddd;text-align:left;';
  return '<table style="border-collapse:collapse;width:100%;font-size:11px"><tr>' +
    titulos.map(function (t) { return '<th style="' + celda + 'background:#1c1f22;color:#fff">' + t + '</th>'; }).join('') + '</tr>' +
    filas.map(function (f) { return '<tr>' + f.map(function (c) { return '<td style="' + celda + '">' + esc(c) + '</td>'; }).join('') + '</tr>'; }).join('') + '</table>';
}
function pagina_(titulo, inf, cuerpo) {
  return '<html><head><meta charset="utf-8"></head><body style="font-family:Arial,sans-serif;color:#222">' +
    '<div style="background:#1c1f22;color:#fff;padding:16px;border-bottom:4px solid #ffc82e"><b style="font-size:20px">GÓMEZ NIETO</b><br>' + titulo +
    '<br>Sábado ' + inf.desde + ' — viernes ' + inf.hasta + '</div>' + cuerpo + '</body></html>';
}
function htmlSecretaria(inf) {
  var f = function (x) { return [x.numero, x.placa, x.tipo, x.motivo, x.fecha]; };
  return pagina_('Informe semanal para Secretaría de Tránsito', inf,
    '<h3>Vehículos ingresados (' + inf.ingresos.length + ')</h3>' + tabla(['N.°', 'Placa', 'Tipo', 'Motivo', 'Ingreso'], inf.ingresos.map(f), 'No hubo ingresos esta semana.') +
    '<h3>Vehículos con salida (' + inf.salidas.length + ')</h3>' + tabla(['N.°', 'Placa', 'Tipo', 'Motivo', 'Salida'], inf.salidas.map(f), 'No hubo salidas esta semana.'));
}
function htmlOperadores(inf) {
  var html = '<h3>Vehículos ingresados (' + inf.ingresos.length + ')</h3>' +
    tabla(['N.°', 'Placa', 'Operador', 'Ingreso'], inf.ingresos.map(function (x) { return [x.numero, x.placa, x.quien, x.fecha]; }), 'Sin ingresos esta semana.') +
    '<h3>Pago por vehículos con salida</h3>';
  Object.keys(inf.operadores).forEach(function (id) {
    var filas = inf.operadores[id], sub = filas.reduce(function (s, x) { return s + x.costos.gruaNeta; }, 0);
    html += '<h4>' + esc(EMPRESAS[id] || 'Otro operador') + '</h4>' +
      tabla(['Placa', 'Salió', 'Valor grúa', 'Neto a pagar'], filas.map(function (x) { return [x.placa, x.fecha, pesos(x.costos.grua), pesos(x.costos.gruaNeta)]; }), '') +
      '<p style="text-align:right"><b>Subtotal: ' + pesos(sub) + '</b></p>';
  });
  if (!Object.keys(inf.operadores).length) html += '<p style="color:#777"><i>Sin salidas esta semana — nada que pagar.</i></p>';
  return pagina_('Informe semanal de pago a operadores de grúa', inf, html + '<h2 style="text-align:right">Total general a pagar: ' + pesos(inf.gruaNeta) + '</h2>');
}
function htmlResumen(inf) {
  return '<p>Semana del sábado ' + inf.desde + ' al viernes ' + inf.hasta + ':</p>' + tabla(['Concepto', 'Valor'], [
    ['Vehículos ingresados', inf.ingresos.length], ['Vehículos con salida', inf.salidas.length], ['En patio ahora', inf.enPatio],
    ['Total cobrado', pesos(inf.total)], ['Secretaría (10%)', pesos(inf.secretaria)], ['Pagos a terceros (20%)', pesos(inf.terceros)],
    ['Neto operadores de grúa', pesos(inf.gruaNeta)], ['Neto parqueadero', pesos(inf.parqueoNeto)]
  ], '') + '<p>Van adjuntos el informe para la Secretaría y el de operadores de grúa.</p>';
}
