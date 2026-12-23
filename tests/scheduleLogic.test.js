import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_CSV_DATA } from '../src/defaultCsv.js';
import {
  parseCSV,
  getAvailableKeys,
  isValidSchedule,
  getStartingDay,
  getTrainDuration,
  formatClock,
  formatViolationDay,
  analyzeMonth,
  getMissingDays,
  analyzePernoctas,
  checkCompliance,
} from '../src/scheduleLogic.js';

const HEADER = 'CLAVE,LMXJVSD,N_CIRC,N_VENTA,SERV,IJ,PRES,SAL,DESDE,HASTA,LLEG,DEJ,FJ';
const csv = (...rows) => [HEADER, ...rows].join('\n');
const turno = (clave, pres, dej) => `${clave},DIARIO,T${clave},T${clave},T,,${pres},,PAMPLONA,PAMPLONA,,${dej},`;
const descanso = (clave) => `${clave},DIARIO,DESCANSO,,,,,,,,,,`;
// Rellena de descansos hasta el día 31 para que los turnos de prueba salgan una sola vez
const descansosDesde = (clave) => Array.from({ length: 32 - clave }, (_, i) => descanso(clave + i));

const analizar = (text, options = {}) => {
  const data = parseCSV(text);
  const availableKeys = getAvailableKeys(data);
  const selectedMonth = options.selectedMonth ?? 2;
  const selectedYear = options.selectedYear ?? 2026;
  const month = analyzeMonth({
    data,
    availableKeys,
    startingKey: String(availableKeys[0]),
    startingDay: getStartingDay(selectedMonth, selectedYear),
    ...options,
    selectedMonth,
    selectedYear,
  });
  return { month, compliance: checkCompliance(month), pernoctas: analyzePernoctas(month) };
};
const avisosEntreCiclos = (c) =>
  [...c.violations, ...c.warnings].filter(v => /ENTRE_CICLOS|NO_DISFRUTADO/.test(v.type));

test('1. dos descansos entre turnos cuentan 48h más las horas de los extremos', () => {
  // Fin 17:00 + 2 descansos + inicio 11:30 = 66,5h: por encima de las 62h
  const ok = analizar(csv(turno(1, '09:00', '17:00'), descanso(2), descanso(3), turno(4, '11:30', '17:00')));
  assert.deepEqual(avisosEntreCiclos(ok.compliance).filter(v => v.fromDay === 1), []);

  // Fin 22:00 + 2 descansos + inicio 06:00 = 56h: merma de 6h
  const merma = analizar(csv(turno(1, '15:00', '22:00'), descanso(2), descanso(3), turno(4, '06:00', '12:00')));
  const aviso = avisosEntreCiclos(merma.compliance).find(v => v.fromDay === 1);
  assert.equal(aviso.value, 56 * 60);
  assert.match(aviso.message, /merma de 6h 0m/);
});

test('1. un solo descanso se compara con las 38h del ciclo reducido', () => {
  // Fin 22:00 + 1 descanso + inicio 06:00 = 32h: merma de 6h
  const { compliance } = analizar(csv(turno(1, '15:00', '22:00'), descanso(2), turno(3, '06:00', '12:00')));
  const aviso = avisosEntreCiclos(compliance).find(v => v.fromDay === 1);
  assert.equal(aviso.type, 'DESCANSO_ENTRE_CICLOS_REDUCIDO');
  assert.equal(aviso.value, 32 * 60);
});

test('2 y 3. el mismo gráfico da el mismo resultado con CRLF, BOM o punto y coma', () => {
  const base = analizar(DEFAULT_CSV_DATA);
  assert.ok(base.month.some(d => d.endsInHotel));
  const variantes = {
    crlf: DEFAULT_CSV_DATA.replace(/\n/g, '\r\n'),
    bom: '\uFEFF' + DEFAULT_CSV_DATA,
    puntoYComa: DEFAULT_CSV_DATA.replace(/,/g, ';').replace(/\n/g, '\r\n'),
  };
  for (const [nombre, texto] of Object.entries(variantes)) {
    assert.deepEqual(analizar(texto), base, nombre);
  }
});

test('3. un archivo sin claves se rechaza y no rompe el análisis', () => {
  assert.equal(isValidSchedule(parseCSV(DEFAULT_CSV_DATA)), true);
  assert.equal(isValidSchedule(parseCSV('')), false);
  assert.equal(isValidSchedule(parseCSV(HEADER)), false);
  assert.equal(isValidSchedule(parseCSV('A,B\n1,2')), false);
  assert.deepEqual(analizar(HEADER, { startingKey: '103' }).month, []);
});

test('4. turno que cruza la medianoche', () => {
  const { month, compliance } = analizar(csv(
    '1,DIARIO,A,A,T,,18:00,18:15,PAMPLONA,X,21:00,,',
    '1,DIARIO,B,B,T,,,21:30,X,PAMPLONA,00:15,00:30,',
    turno(2, '06:00', '10:00'),
    descanso(3),
  ));
  assert.equal(month[0].totalShiftMinutes, 6.5 * 60);
  const enlace = compliance.enlacesDeJornada[0];
  assert.deepEqual([enlace.dia1, enlace.dia2, enlace.descansoMinutos], [1, 2, 5.5 * 60]);
});

test('4. servicio que empieza pasada la medianoche dentro del mismo turno', () => {
  const { month } = analizar(csv(
    '1,DIARIO,A,A,T,,20:00,,PAMPLONA,X,,23:50,',
    '1,DIARIO,B,B,T,,00:20,,X,PAMPLONA,,02:00,',
    descanso(2),
  ));
  assert.equal(month[0].totalShiftMinutes, 6 * 60);
  assert.equal(formatClock(month[0].endTime), '02:00');
});

test('4. las 00:00 son una hora válida de fin', () => {
  const { month } = analizar(csv('1,DIARIO,A,A,T,,18:00,,PAMPLONA,X,23:45,00:00,', descanso(2)));
  assert.equal(month[0].endTime, 24 * 60);
  assert.equal(month[0].totalShiftMinutes, 6 * 60);
});

test('4. un solape pequeño entre servicios no se toma por un cambio de día', () => {
  const { month } = analizar(csv(
    '1,DIARIO,A,A,T,,08:00,,PAMPLONA,X,,10:00,',
    '1,DIARIO,B,B,T,,09:50,,X,PAMPLONA,,13:00,',
    descanso(2),
  ));
  assert.equal(month[0].totalShiftMinutes, 5 * 60);
});

test('5. en un enlace la mayor dedicación se cuenta una sola vez', () => {
  // 12:00-22:00 (10h) + 8h de descanso + 06:00-12:00 (6h) = 24h fusionadas
  const { compliance } = analizar(csv(turno(1, '12:00', '22:00'), turno(2, '06:00', '12:00'), ...descansosDesde(3)));
  const enlaces = compliance.enlacesDeJornada;
  assert.equal(enlaces.length, 1);
  assert.equal(enlaces[0].mayorDedicFusionada, 24 * 60 - 540);
  assert.equal(compliance.summary.totalMayorDedicacion, 24 * 60 - 540);
  assert.equal(compliance.warnings.filter(w => w.type === 'MAYOR_DEDICACION').length, 0);
});

test('5. tres turnos encadenados forman una única jornada', () => {
  const rows = [turno(1, '12:00', '22:00'), turno(2, '06:00', '15:00'), turno(3, '00:00', '06:00'), ...descansosDesde(4)];
  const { compliance } = analizar(csv(...rows));
  assert.equal(compliance.enlacesDeJornada.length, 2);
  // De las 12:00 del día 1 a las 06:00 del día 3 = 42h
  assert.equal(compliance.summary.totalMayorDedicacion, 42 * 60 - 540);
});

test('6. el día 1 sale del calendario', () => {
  assert.equal(getStartingDay(11, 2026), 'M'); // 1 dic 2026, martes
  assert.equal(getStartingDay(1, 2026), 'D'); // 1 feb 2026, domingo
  assert.equal(getStartingDay(5, 2026), 'L'); // 1 jun 2026, lunes
});

test('7. datos para las exportaciones', () => {
  const [ss, tren] = parseCSV(DEFAULT_CSV_DATA);
  assert.equal(getTrainDuration(ss), 60);
  assert.equal(getTrainDuration(tren), 87);
  assert.equal(getTrainDuration({ SERV: 'T' }), null);
  assert.equal(formatClock(24 * 60 + 30), '00:30');
  assert.equal(formatClock(null), '-');
  assert.equal(formatViolationDay({ day: 5 }), 5);
  assert.equal(formatViolationDay({ fromDay: 5, toDay: 6 }), '5-6');
  assert.equal(formatViolationDay({ type: 'LIMITE_MENSUAL_EXCEDIDO' }), 'Mes');
  assert.ok(Number.isFinite(analizar(DEFAULT_CSV_DATA).compliance.totalExcesoMensual));
});

test('9. los días sin filas en el gráfico se detectan y no alteran los descansos', () => {
  // Marzo de 2026 empieza en domingo; la clave 2 solo tiene filas de martes a domingo
  const text = csv(turno(1, '08:00', '16:00'), turno(2, '08:00', '16:00').replace('DIARIO', 'MXJVSD'), turno(3, '08:00', '16:00'));
  const { month, compliance } = analizar(text);
  const missing = getMissingDays({
    monthAnalysis: month,
    availableKeys: [1, 2, 3],
    startingKey: '1',
    startingDay: 'D',
    daysInMonth: 31,
  });
  assert.deepEqual(missing, [
    { day: 2, key: '2', dayName: 'Lunes' },
    { day: 23, key: '2', dayName: 'Lunes' },
  ]);
  assert.equal(month.length, 29);
  // Del fin del día 1 (16:00) al inicio del día 3 (08:00) hay 40h
  assert.equal(compliance.restPeriods.find(r => r.fromDay === 1).minutes, 40 * 60);
});

test('9. el gráfico de ejemplo no tiene días sin datos', () => {
  const { month } = analizar(DEFAULT_CSV_DATA);
  assert.equal(month.length, 31);
});

test('8. las infracciones se ordenan de más a menos grave', () => {
  const { compliance } = analizar(DEFAULT_CSV_DATA, { startingKey: '102', delayOverrides: { 1: 420, 2: 420, 3: 420 } });
  const orden = compliance.violations.map(v => ['critica', 'alta', 'media', 'baja'].indexOf(v.severity));
  assert.ok(new Set(orden).size > 1);
  assert.deepEqual(orden, [...orden].sort((a, b) => a - b));
});

// ── Marco Regulador del Personal de Intervención Regionales (2003) ──────────────

const fila = (clave, serv, inicio, fin, { desde = 'PAMPLONA', hasta = 'PAMPLONA', hotel = false, circ = 'X' } = {}) =>
  serv === 'SS'
    ? `${clave},DIARIO,${circ},${circ},SS,,,${inicio},${desde},${hasta},${fin},,${hotel ? 'HOTEL' : ''}`
    : `${clave},DIARIO,${circ},${circ},${serv},,${inicio},,${desde},${hasta},,${fin},${hotel ? 'HOTEL' : ''}`;
// Un solo turno (día 1) seguido de descansos hasta fin de mes
const unTurno = (filas, options) => {
  const r = analizar(csv(...filas, ...descansosDesde(2)), options);
  return { ...r, dia: r.month[0] };
};
// Ciclo de 5 turnos y 2 descansos, el primero de los días 1 a 5
const ciclo = (turnos, options) => {
  const r = analizar(csv(...turnos.flat(), descanso(6), descanso(7)), options);
  const delCiclo = lista => lista.filter(v => (v.fromDay ?? v.day) <= 5);
  return { ...r, infracciones: delCiclo(r.compliance.violations), avisos: delCiclo(r.compliance.warnings) };
};
const tipos = lista => lista.map(v => v.type);

test('2.24 un intervalo de menos de 90 min entre servicios es trabajo efectivo; uno de 90, no', () => {
  assert.equal(unTurno([fila(1, 'T', '08:00', '10:00'), fila(1, 'T', '11:29', '13:00')]).dia.adjustedEffectiveMinutes, 5 * 60);
  assert.equal(unTurno([fila(1, 'T', '08:00', '10:00'), fila(1, 'T', '11:30', '13:00')]).dia.adjustedEffectiveMinutes, 3.5 * 60);
});

test('2.25 y 2.27 cuentan todas las esperas y viajes sin servicio menos el más largo', () => {
  // Clave 103 real: 15 de espera previa + SS 52 + espera 60 + 232 + intervalo 41 + 162.
  // Se descuenta solo la espera de 60 → 502 min
  const { month } = analizar(DEFAULT_CSV_DATA, { startingKey: '103' });
  assert.equal(month[0].adjustedEffectiveMinutes, 502);
  assert.equal(month[0].totalShiftMinutes, 562); // de 12:54 a 22:16
  assert.equal(formatClock(month[0].startTime), '12:54');
});

test('2.25 un taxi no tiene los 15 min de espera previa al tren', () => {
  const { dia } = unTurno([fila(1, 'SS', '11:30', '12:30', { circ: 'TAXI' }), fila(1, 'T', '12:30', '15:00')]);
  assert.equal(formatClock(dia.startTime), '11:30');
  assert.equal(dia.adjustedEffectiveMinutes, 150);
});

test('2.24 el retraso alarga el último servicio y cuenta como efectivo', () => {
  const { dia } = unTurno([fila(1, 'T', '08:00', '13:00')], { delayOverrides: { 1: 45 } });
  assert.equal(dia.adjustedEffectiveMinutes, 5 * 60 + 45);
  assert.equal(dia.workedMinutes, 5 * 60 + 45);
});

test('2.31 la mayor dedicación empieza a las 9 h naturales', () => {
  assert.equal(unTurno([fila(1, 'T', '08:00', '17:00')]).compliance.summary.totalMayorDedicacion, 0);
  assert.equal(unTurno([fila(1, 'T', '08:00', '17:30')]).compliance.summary.totalMayorDedicacion, 30);
});

test('2.21 más de 11 h naturales no es infracción si la jornada efectiva no pasa de 9 h', () => {
  const { dia, compliance } = unTurno([fila(1, 'T', '08:00', '12:00'), fila(1, 'T', '16:00', '20:00')]);
  assert.equal(dia.totalShiftMinutes, 12 * 60);
  assert.deepEqual(compliance.violations, []);
});

test('2.21 más de 9 h efectivas es una sola infracción, salvo en turnos de ida y regreso', () => {
  const exceso = unTurno([fila(1, 'T', '08:00', '13:00'), fila(1, 'T', '14:00', '18:00')]).compliance;
  assert.deepEqual(tipos(exceso.violations), ['JORNADA_EFECTIVA_MAXIMA']);

  const ida = { desde: 'PAMPLONA', hasta: 'MADRID' };
  const vuelta = { desde: 'MADRID', hasta: 'PAMPLONA' };
  const ampliada = unTurno([fila(1, 'T', '08:00', '13:00', ida), fila(1, 'T', '14:00', '18:00', vuelta)]).compliance;
  assert.deepEqual(ampliada.violations, []);
  assert.ok(tipos(ampliada.warnings).includes('JORNADA_AMPLIADA_IDA_Y_REGRESO'));

  const idaLarga = unTurno([fila(1, 'T', '06:00', '12:30', ida), fila(1, 'T', '13:00', '18:00', vuelta)]).compliance;
  assert.deepEqual(tipos(idaLarga.violations), ['JORNADA_EFECTIVA_MAXIMA']);
});

test('2.33 en un enlace las 9 h efectivas se comprueban sobre los dos turnos', () => {
  // Dos turnos de 5h con 9h de descanso en residencia: ninguno pasa de 9h, pero juntos son 10h
  const { compliance } = analizar(csv(turno(1, '15:00', '20:00'), turno(2, '05:00', '10:00'), ...descansosDesde(3)));
  assert.equal(compliance.enlacesDeJornada[0].jornadaEfectivaFusionada, 10 * 60);
  const infraccion = compliance.violations.find(v => v.type === 'JORNADA_EFECTIVA_MAXIMA');
  assert.equal(infraccion.day, 1);
  assert.equal(infraccion.value, 10 * 60);
});

test('2.28 el 50% solo se aplica al viaje sin servicio que no ha contado ya como efectivo', () => {
  // Espera previa 15 + SS 3h + T 3h: el SS es el más largo y no es efectivo → 195 + 90
  const largo = unTurno([fila(1, 'SS', '08:00', '11:00'), fila(1, 'T', '11:00', '14:00')]).compliance.ciclosAnalysis[0];
  assert.equal(largo.jornadaCiclica, 195 + 90);
  // SS 1h + espera 2h + T 3h: se descuenta la espera y el SS ya cuenta entero → 15 + 60 + 180
  const corto = unTurno([fila(1, 'SS', '08:00', '09:00'), fila(1, 'T', '11:00', '14:00')]).compliance.ciclosAnalysis[0];
  assert.equal(corto.ssNoComputado, 0);
  assert.equal(corto.jornadaCiclica, 255);
});

test('2.28 más de 6 h de viajes sin servicio en un ciclo', () => {
  const conSS = (horas) => [1, 2, 3, 4, 5].map(k => [fila(k, 'SS', '08:00', horas), fila(k, 'T', '10:00', '14:00')]);
  assert.ok(!tipos(ciclo(conSS('09:12')).infracciones).includes('VIAJES_SIN_SERVICIO_CICLO')); // 6h justas
  assert.ok(tipos(ciclo(conSS('09:13')).infracciones).includes('VIAJES_SIN_SERVICIO_CICLO'));
});

test('2.34 un descanso reducido por ciclo está permitido, pero su merma suma', () => {
  const { infracciones, avisos, compliance } = ciclo([
    turno(1, '12:00', '20:00'), ...[2, 3, 4, 5].map(k => turno(k, '08:00', '16:00')),
  ]);
  assert.deepEqual(infracciones, []);
  const merma = avisos.find(v => v.type === 'MERMA_PERMITIDA');
  assert.equal(merma.excess, 2 * 60);
  assert.ok(compliance.summary.totalMermaDescanso >= 2 * 60);
});

test('2.34 el segundo descanso reducido del ciclo es infracción', () => {
  const { infracciones, avisos } = ciclo([
    turno(1, '12:00', '20:00'), turno(2, '08:00', '16:00'), turno(3, '12:00', '20:00'), turno(4, '08:00', '16:00'), turno(5, '08:00', '16:00'),
  ]);
  assert.deepEqual(infracciones.map(v => [v.type, v.fromDay]), [['MERMA_DESCANSO_DIARIO', 3]]);
  assert.ok(avisos.some(v => v.type === 'MERMA_PERMITIDA' && v.fromDay === 1));
});

test('2.48 si el ciclo no llega a 42 h en residencia, la merma no se permite', () => {
  const noche = (k, ini, fin) => fila(k, 'T', ini, fin, { hotel: true });
  // Tres noches fuera (8h, 16h, 16h) y dos descansos en residencia de 16h: 32h en residencia
  const conMerma = ciclo([noche(1, '14:00', '22:00'), noche(2, '06:00', '14:00'), noche(3, '06:00', '14:00'), turno(4, '06:00', '14:00'), turno(5, '06:00', '14:00')]);
  assert.deepEqual(tipos(conMerma.infracciones), ['MERMA_DESCANSO_DIARIO']);
  // Sin merma, el incumplimiento es del ciclo
  const sinMerma = ciclo([1, 2, 3].map(k => noche(k, '06:00', '14:00')).concat([4, 5].map(k => turno(k, '06:00', '14:00'))));
  assert.deepEqual(tipos(sinMerma.infracciones), ['DESCANSO_DIARIO_CICLO']);
});

test('2.33 la merma causada por un retraso no es infracción del gráfico', () => {
  const { infracciones, avisos } = ciclo([1, 2, 3, 4, 5].map(k => turno(k, '08:00', '16:00')), { delayOverrides: { 2: 180 } });
  assert.deepEqual(tipos(infracciones).filter(t => /MERMA|DESCANSO/.test(t)), []);
  assert.equal(avisos.find(v => v.type === 'MERMA_POR_RETRASO').excess, 60);
});

test('los ciclos cortados por el cambio de mes son provisionales y no van al fondo', () => {
  // 5 turnos de 8h (40h) por ciclo: 235 min sobre 36h 5min. Cuatro ciclos completos y uno
  // cortado (días 29 a 31) con 3 x 47 = 141 min
  const { compliance } = ciclo([1, 2, 3, 4, 5].map(k => turno(k, '08:00', '16:00')));
  assert.deepEqual(compliance.ciclosAnalysis.map(c => c.completo), [true, true, true, true, false]);
  assert.equal(compliance.summary.totalHorasExtraCiclo, 4 * 235);
  assert.equal(compliance.summary.horasExtraProvisionales, 141);

  // Empezando en la clave 3, el primer ciclo viene del mes anterior
  const cortado = ciclo([1, 2, 3, 4, 5].map(k => turno(k, '08:00', '16:00')), { startingKey: '3' });
  assert.equal(cortado.compliance.ciclosAnalysis[0].completo, false);
});

test('la jornada cíclica es de 7h 13min por día de trabajo (III Convenio)', () => {
  const { compliance } = ciclo([1, 2, 3, 4, 5].map(k => turno(k, '08:00', '15:13')));
  assert.equal(compliance.ciclosAnalysis[0].maximoCiclico, 36 * 60 + 5);
  assert.equal(compliance.summary.totalHorasExtraCiclo, 0);
});

test('2.42 cada 8 h acumuladas en el fondo dan un descanso compensatorio', () => {
  // Cuatro ciclos de un solo turno de 9h: 540 - 433 = 107 min de horas extra cada uno (428).
  // El retraso del día 1 completa el fondo hasta el valor que se quiere probar
  const filas = Array.from({ length: 31 }, (_, d) => (d % 3 === 0 && d < 12 ? turno(d + 1, '08:00', '17:00') : descanso(d + 1)));
  const fondo = (retraso) => analizar(csv(...filas), { delayOverrides: { 1: retraso } }).compliance.summary;
  assert.deepEqual([fondo(51).fondoCompensacion, fondo(51).descansosCompensatorios], [479, 0]);
  assert.deepEqual([fondo(52).fondoCompensacion, fondo(52).descansosCompensatorios], [480, 1]);
});
