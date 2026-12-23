// Lógica de cálculo del análisis (sin React), separada de App.jsx para poder probarla.

export const dayMap = {
  'L': 'Lunes',
  'M': 'Martes',
  'X': 'Miércoles',
  'J': 'Jueves',
  'V': 'Viernes',
  'S': 'Sábado',
  'D': 'Domingo'
};

export const dayOrder = ['L', 'M', 'X', 'J', 'V', 'S', 'D'];

export const getDaysInMonth = (month, year) => new Date(year, month + 1, 0).getDate();

// Día de la semana (L-D) en que cae el día 1 del mes
export const getStartingDay = (month, year) => dayOrder[(new Date(year, month, 1).getDay() + 6) % 7];

// Convierte el CSV en objetos. Admite saltos de línea de Windows, BOM y separador ',' o ';'
// (Excel en español guarda los CSV con ';').
export const parseCSV = (text) => {
  const lines = text.replace(/^\uFEFF/, '').trim().split(/\r\n|\n|\r/);
  const separator = lines[0].split(';').length > lines[0].split(',').length ? ';' : ',';
  const headers = lines[0].split(separator).map(h => h.trim());
  return lines.slice(1).map(line => {
    const values = line.split(separator);
    return headers.reduce((obj, header, index) => {
      obj[header] = (values[index] || '').trim();
      return obj;
    }, {});
  });
};

// Claves únicas del CSV, ordenadas
export const getAvailableKeys = (data) => {
  const keys = new Set();
  data.forEach(row => {
    const key = parseInt(row.CLAVE);
    if (!isNaN(key)) {
      keys.add(key);
    }
  });
  return Array.from(keys).sort((a, b) => a - b);
};

export const isValidSchedule = (data) =>
  data.length > 0 && 'CLAVE' in data[0] && 'LMXJVSD' in data[0] && getAvailableKeys(data).length > 0;

// Constantes normativas. Los números entre paréntesis son los puntos del Marco Regulador
// del Personal de Intervención Regionales (3 de noviembre de 2003).
const JORNADA_EFECTIVA_DIARIA_MAX = 540;  // 9h de trabajo efectivo al día (2.21)
const MAYOR_DEDICACION_UMBRAL = 540;      // 9h naturales dentro de la misma jornada (2.31)
const INTERVALO_EFECTIVO_MAX = 90;        // los intervalos menores entre servicios efectivos son trabajo efectivo (2.24)
const ESPERA_PREVIA_SS = 15;              // espera antes de salir en tren sin servicio (2.25)
const SS_CICLO_MAX = 360;                 // 6h de viaje sin servicio por ciclo (2.28)
const IDA_MAX = 360;                      // 6h de ida para poder ampliar la jornada de ida y regreso (2.21)
const INCIDENCIAS_MINUTOS = 480;          // 8h fijas para los turnos de incidencias
// 7h 13min: 1.536h / 213 días (III Convenio Grupo Renfe, cláusula 5.ª). Provisional, pendiente de
// confirmar con el sindicato: el Marco Regulador, anterior, fija 8h por día de trabajo (2.41)
export const JORNADA_CICLICA_POR_DIA = 433;
const DESCANSO_MIN_RESIDENCIA = 840;      // 14h (2.29)
const DESCANSO_EMPALME_RESIDENCIA = 600;  // 10h: mínimo para finalizar jornada en residencia (2.33)
const DESCANSO_MIN_FUERA = 540;           // 9h (2.29)
const DESCANSO_EMPALME_FUERA = 360;       // 6h: mínimo para finalizar jornada fuera de residencia (2.33)
const DESCANSO_DIARIO_CICLO_MIN = 3600;   // 60h de descansos diarios en el ciclo normal (2.48)
const DESCANSO_DIARIO_CICLO_RESIDENCIA_MIN = 2520; // de ellas, 42h en la residencia (2.48)
const DESCANSO_ENTRE_CICLOS_NORMAL = 3720;   // 62h (2.49)
const DESCANSO_ENTRE_CICLOS_REDUCIDO = 2280; // 38h (2.50)
const DIAS_CICLO_NORMAL = 5;              // 5 días de trabajo y 2 de descanso (2.36)
const LIMITE_MENSUAL_GRAFIADO = 1500;     // 25h de mayor dedicación + merma por mes (2.2)
const LIMITE_COMPENSACION = 1800;         // 30h: el exceso pasa al fondo de compensación (2.42)
const FONDO_COMPENSACION_DESCANSO = 480;  // 8h acumuladas → 1 descanso compensatorio (2.42)

export const matchesDayPattern = (pattern, day) => {
  if (pattern === 'DIARIO') return true;
  return pattern.includes(day);
};

const parseTime = (timeStr) => {
  if (!timeStr || timeStr === '') return null;
  const [hours, minutes] = timeStr.split(':').map(Number);
  const total = hours * 60 + minutes;
  return Number.isNaN(total) ? null : total;
};

export const formatMinutes = (minutes) => {
  if (minutes === 0) return '0h 0m';
  const hours = Math.floor(minutes / 60);
  const mins = Math.round(minutes % 60);
  return `${hours}h ${mins}m`;
};

// Sitúa los servicios del turno en una línea de tiempo continua (minutos desde las
// 00:00 del día en que empieza el turno). Tras la medianoche los valores superan 1440.
// El retraso alarga el último servicio: se trabaja hasta que se cesa en él (2.24).
const getShiftSegments = (trains, delayMinutes = 0) => {
  const segments = [];
  let offset = 0;
  let prevEnd = null;
  for (const train of trains) {
    const isSS = train.SERV === 'SS' || train.SERV === 'TAXI';
    const isTaxi = train.SERV === 'TAXI' || train.N_CIRC === 'TAXI';
    const pres = parseTime(train.PRES);
    const sal = parseTime(train.SAL);
    const lleg = parseTime(train.LLEG);
    const dej = parseTime(train.DEJ);
    // Los viajes sin servicio no tienen toma ni deje (2.35)
    let start = isSS ? sal ?? pres : pres ?? sal;
    let end = isSS ? lleg ?? dej : dej ?? lleg;
    if (start !== null) {
      start += offset;
      // Un retroceso pequeño es un solape entre servicios; uno de más de 12h, un cambio de día
      if (prevEnd !== null && prevEnd - start > 12 * 60) {
        start += 24 * 60;
        offset += 24 * 60;
      }
    }
    if (end !== null) {
      end += offset;
      if (start !== null && end < start) {
        end += 24 * 60;
        offset += 24 * 60;
      }
      prevEnd = end;
    }
    let minutes = start !== null && end !== null ? end - start : 0;
    if (train.DESDE === 'INCIDENCIAS') minutes = INCIDENCIAS_MINUTOS;
    if (start === null && end === null && minutes === 0) continue;
    segments.push({ start, end, minutes, isSS, delay: 0, esperaPrevia: isSS && !isTaxi ? ESPERA_PREVIA_SS : 0, train });
  }
  if (delayMinutes > 0 && segments.length > 0) {
    const last = segments[segments.length - 1];
    if (last.end !== null) last.end += delayMinutes;
    last.minutes += delayMinutes;
    last.delay = delayMinutes;
  }
  return segments;
};

// Jornada formada por uno o varios turnos enlazados, según los puntos 2.24 a 2.28:
// - son trabajo efectivo los servicios y los intervalos de menos de 90min entre dos de ellos
// - si hay varias esperas o viajes sin servicio, son efectivos todos menos el más largo
const calculateJornada = (segments) => {
  let serviceMinutes = 0;
  let ssMinutes = 0;
  let waitMinutes = 0;
  let effectiveMinutes = 0;
  const situations = [];

  segments.forEach((segment, i) => {
    if (i === 0) {
      if (segment.esperaPrevia > 0) {
        waitMinutes += segment.esperaPrevia;
        situations.push({ isSS: false, minutes: segment.esperaPrevia });
      }
    } else {
      const prev = segments[i - 1];
      const gap = prev.end !== null && segment.start !== null ? segment.start - prev.end : 0;
      if (gap > 0) {
        waitMinutes += gap;
        if (!prev.isSS && !segment.isSS && gap < INTERVALO_EFECTIVO_MAX) {
          effectiveMinutes += gap;
        } else {
          situations.push({ isSS: false, minutes: gap });
        }
      }
    }
    if (segment.isSS) {
      ssMinutes += segment.minutes;
      situations.push({ isSS: true, minutes: segment.minutes });
    } else {
      serviceMinutes += segment.minutes;
      effectiveMinutes += segment.minutes;
    }
  });

  const longest = situations.reduce((max, s) => (max === null || s.minutes > max.minutes ? s : max), null);
  effectiveMinutes += situations.reduce((sum, s) => sum + s.minutes, 0) - (longest ? longest.minutes : 0);

  const starts = segments.filter(s => s.start !== null).map((s, i) => s.start - (i === 0 ? s.esperaPrevia : 0));
  const ends = segments.map(s => s.end).filter(t => t !== null);
  const start = starts.length > 0 ? Math.min(...starts) : null;
  const end = ends.length > 0 ? Math.max(...ends) : null;

  return {
    start,
    end,
    naturalMinutes: start !== null && end !== null ? Math.max(0, end - start) : 0,
    effectiveMinutes,
    serviceMinutes,
    ssMinutes,
    waitMinutes,
    // Viaje sin servicio que no ha contado como efectivo: computa al 50% en el ciclo (2.28)
    ssNoComputado: longest && longest.isSS ? longest.minutes : 0,
  };
};

// Esperas entre servicios consecutivos del turno
const getWaitsBetweenTrains = (segments) => {
  const rests = [];
  for (let i = 1; i < segments.length; i++) {
    const prev = segments[i - 1];
    const next = segments[i];
    if (prev.end === null || next.start === null || next.start < prev.end) continue;
    rests.push({
      minutes: next.start - prev.end,
      from: prev.train.N_VENTA,
      to: next.train.N_VENTA,
      fromEnd: formatClock(prev.end),
      toStart: formatClock(next.start),
    });
  }
  return rests;
};

// Turno formado solo por ida y regreso, con ida de 6h como máximo: su jornada efectiva
// puede ampliarse por encima de las 9h (2.21)
const isIdaYRegreso = (trains) => {
  if (trains.length !== 2 || trains.some(t => t.SERV === 'SS' || t.SERV === 'TAXI' || t.DESDE === 'INCIDENCIAS')) return false;
  const [ida, vuelta] = trains;
  const salida = parseTime(ida.SAL) ?? parseTime(ida.PRES);
  const llegada = parseTime(ida.LLEG) ?? parseTime(ida.DEJ);
  if (salida === null || llegada === null) return false;
  const duracion = llegada < salida ? llegada - salida + 24 * 60 : llegada - salida;
  return ida.DESDE !== ida.HASTA && ida.HASTA === vuelta.DESDE && ida.DESDE === vuelta.HASTA && duracion <= IDA_MAX;
};

// Descanso real (en minutos) entre el fin de un turno y el inicio de otro posterior
const getRestBetweenDays = (cur, nxt) =>
  (nxt.day - cur.day) * 24 * 60 - cur.endTime + nxt.startTime;

// Duración de un servicio suelto, en minutos (null si faltan horas)
export const getTrainDuration = (train) => {
  const isSS = train.SERV === 'SS';
  const start = isSS ? parseTime(train.SAL) : parseTime(train.PRES) ?? parseTime(train.SAL);
  const end = isSS ? parseTime(train.LLEG) : parseTime(train.DEJ) ?? parseTime(train.LLEG);
  if (start === null || end === null) return null;
  return end < start ? end - start + 24 * 60 : end - start;
};

// Minutos → "HH:MM" (las horas pasadas la medianoche se muestran como hora del día siguiente)
export const formatClock = (minutes) => {
  if (minutes === null || minutes === undefined) return '-';
  const inDay = ((minutes % (24 * 60)) + 24 * 60) % (24 * 60);
  return `${Math.floor(inDay / 60).toString().padStart(2, '0')}:${(inDay % 60).toString().padStart(2, '0')}`;
};

// Día o días a los que se refiere una infracción; las del cómputo mensual afectan a todo el mes
export const formatViolationDay = (v) =>
  v.day || (v.fromDay ? `${v.fromDay}-${v.toDay}` : 'Mes');

export const analyzeMonth = ({
  data,
  availableKeys,
  startingKey,
  startingDay,
  selectedMonth,
  selectedYear,
  incidenciaOverrides = {},
  delayOverrides = {},
}) => {
  const results = [];
  if (availableKeys.length === 0) return results;
  let currentKey = parseInt(startingKey);
  let currentDayIndex = dayOrder.indexOf(startingDay);
  
  const daysInMonth = getDaysInMonth(selectedMonth, selectedYear);
  for (let day = 1; day <= daysInMonth; day++) {
    const dayCode = dayOrder[currentDayIndex];
    const keyStr = currentKey.toString();
    
    let trainsForDay = data.filter(row => 
      row.CLAVE === keyStr && matchesDayPattern(row.LMXJVSD, dayCode)
    );

    // Verificar si es INCIDENCIAS y hay una sustitución definida
    const isIncidencia = trainsForDay.length > 0 && trainsForDay[0].DESDE === 'INCIDENCIAS';
    const hasOverride = incidenciaOverrides[day];

    if (isIncidencia && hasOverride) {
      // Usar la clave sustituta en lugar de INCIDENCIAS
      trainsForDay = data.filter(row => 
        row.CLAVE === hasOverride && matchesDayPattern(row.LMXJVSD, dayCode)
      );
    }
    
    if (trainsForDay.length > 0 && trainsForDay[0].N_CIRC === 'DESCANSO') {
      results.push({
        day,
        key: keyStr,
        dayName: dayMap[dayCode],
        type: 'DESCANSO',
        workedMinutes: 0,
        effectiveMinutes: 0,
        adjustedEffectiveMinutes: 0,
        ssMinutes: 0,
        totalShiftMinutes: 0,
        waitMinutes: 0,
        mayorDedicacionMinutes: 0,
        trains: [],
        rests: [],
        endsInHotel: false,
        isInResidence: true,
        startTime: null,
        endTime: null
      });
  } else if (trainsForDay.length > 0) {
    const delayMinutes = delayOverrides[day] || 0;
    const segments = getShiftSegments(trainsForDay, delayMinutes);
    const jornada = calculateJornada(segments);
    const endsInHotel = trainsForDay[trainsForDay.length - 1].FJ === 'HOTEL';

    results.push({
      day,
      key: hasOverride || keyStr,
      originalKey: keyStr,
      dayCode,
      isIncidencia: isIncidencia && !hasOverride,
      wasIncidencia: isIncidencia,
      overrideKey: hasOverride || null,
      dayName: dayMap[dayCode],
      type: 'TRABAJO',
      workedMinutes: jornada.serviceMinutes + jornada.ssMinutes + jornada.waitMinutes,
      effectiveMinutes: jornada.serviceMinutes, // solo servicios (T/AUX)
      adjustedEffectiveMinutes: jornada.effectiveMinutes, // jornada efectiva (2.24 a 2.27)
      ssMinutes: jornada.ssMinutes,
      waitMinutes: jornada.waitMinutes,
      totalShiftMinutes: jornada.naturalMinutes,
      mayorDedicacionMinutes: Math.max(0, jornada.naturalMinutes - MAYOR_DEDICACION_UMBRAL),
      delayMinutes,
      segments,
      trains: trainsForDay,
      rests: getWaitsBetweenTrains(segments),
      endsInHotel,
      isInResidence: !endsInHotel,
      startTime: jornada.start,
      endTime: jornada.end, // incluye el retraso
    });
  }

    // Rotar a la siguiente clave disponible
    const currentKeyIndex = availableKeys.indexOf(currentKey);
    if (currentKeyIndex !== -1 && currentKeyIndex < availableKeys.length - 1) {
      currentKey = availableKeys[currentKeyIndex + 1];
    } else {
      currentKey = availableKeys[0]; // Volver a la primera clave
    }

    currentDayIndex++;
    if (currentDayIndex >= 7) currentDayIndex = 0;
  }

  // ¿El primer y el último ciclo del mes siguen en los meses vecinos? Se mira si la clave que
  // toca justo antes y justo después del mes es descanso, suponiendo la misma rotación.
  const isRestDay = (key, dayCode) => data.some(row =>
    row.CLAVE === String(key) && matchesDayPattern(row.LMXJVSD, dayCode) && row.N_CIRC === 'DESCANSO'
  );
  const total = availableKeys.length;
  const previousKey = availableKeys[(availableKeys.indexOf(parseInt(startingKey)) - 1 + total) % total];
  const previousDayCode = dayOrder[(dayOrder.indexOf(startingDay) + 6) % 7];
  const first = results[0];
  const last = results[results.length - 1];
  if (first && first.day === 1) first.cicloEmpiezaAntes = !isRestDay(previousKey, previousDayCode);
  if (last && last.day === daysInMonth) last.cicloSigueDespues = !isRestDay(currentKey, dayOrder[currentDayIndex]);

  return results;
};

// Días del mes que se quedan fuera del análisis porque su clave no tiene filas en el CSV
// para ese día de la semana
export const getMissingDays = ({ monthAnalysis, availableKeys, startingKey, startingDay, daysInMonth }) => {
  if (availableKeys.length === 0) return [];
  const present = new Set(monthAnalysis.map(d => d.day));
  const firstKeyIndex = availableKeys.indexOf(parseInt(startingKey));
  const firstDayIndex = dayOrder.indexOf(startingDay);
  const missing = [];
  for (let day = 1; day <= daysInMonth; day++) {
    if (present.has(day)) continue;
    missing.push({
      day,
      key: String(availableKeys[(firstKeyIndex + day - 1) % availableKeys.length] ?? startingKey),
      dayName: dayMap[dayOrder[(firstDayIndex + day - 1) % 7]],
    });
  }
  return missing;
};

// Información de pernoctas (noches en hotel con tiempos de descanso)
export const analyzePernoctas = (monthAnalysis) => {
  const pernoctas = [];

  for (let i = 0; i < monthAnalysis.length - 1; i++) {
    const currentDay = monthAnalysis[i];
    const nextDay = monthAnalysis[i + 1];

    // Solo si el día actual termina en hotel
    if (currentDay.endsInHotel && currentDay.type === 'TRABAJO' && nextDay.type === 'TRABAJO') {
      const llegada = currentDay.endTime; // Ya incluye retrasos si los hay
      const salida = nextDay.startTime;

      let descansoMinutos = 0;
      if (llegada !== null && salida !== null) {
        descansoMinutos = getRestBetweenDays(currentDay, nextDay);
      }

      // Determinar ubicación (último destino del día)
      const lastTrain = currentDay.trains[currentDay.trains.length - 1];
      const ubicacion = lastTrain?.HASTA || 'Desconocido';
      const esResidencia = ubicacion.toUpperCase().includes('PAMPLONA');

      // Determinar estado según umbrales
      let estado = 'OK';
      let esMerma = false;
      let esEmpalme = false;

      if (esResidencia) {
        if (descansoMinutos < 600) { // < 10h
          estado = 'EMPALME';
          esEmpalme = true;
        } else if (descansoMinutos < 840) { // < 14h
          estado = 'MERMA';
          esMerma = true;
        }
      } else {
        if (descansoMinutos < 360) { // < 6h
          estado = 'EMPALME';
          esEmpalme = true;
        } else if (descansoMinutos < 540) { // < 9h
          estado = 'MERMA';
          esMerma = true;
        }
      }

      pernoctas.push({
        dia: currentDay.day,
        diaSiguiente: nextDay.day,
        ubicacion,
        esResidencia,
        llegada,
        salida,
        descansoMinutos,
        estado,
        esMerma,
        esEmpalme,
        claveActual: currentDay.key,
        claveSiguiente: nextDay.key,
        retrasoAplicado: currentDay.delayMinutes || 0
      });
    }
  }

  return pernoctas;
};

// =============================================
// ANÁLISIS DE CUMPLIMIENTO DE NORMATIVA
// Marco Regulador de Intervención MD
// =============================================

export const checkCompliance = (monthAnalysis) => {
  const violations = [];
  const warnings = [];
  const enlacesDeJornada = []; // días fusionados por empalme
  const summary = {
    jornadaEfectivaViolations: 0,
    ssCicloViolations: 0,
    mermasNoPermitidas: 0,
    descansoEntreciclasViolations: 0,
    totalMayorDedicacion: 0,
    totalMermaDescanso: 0,
    totalHorasExtraCiclo: 0, // solo ciclos cerrados
    horasExtraProvisionales: 0, // ciclos que empiezan o acaban fuera del mes
    totalEmpalmes: 0,
    descansosSinDisfrutar: 0,
    limiteMensualExceeded: false,
    fondoCompensacion: 0,
    descansosCompensatorios: 0,
  };

  // ── PASO 1: Formar las jornadas y detectar enlaces (empalmes) ───────────
  // La jornada no finaliza hasta alcanzar el descanso mínimo (10h en residencia / 6h
  // fuera, punto 2.33). Si no se alcanza, el turno siguiente es la misma jornada, y el
  // descanso intermedio es una espera más dentro de ella.
  const workDaysSeq = monthAnalysis.filter(d => d.type === 'TRABAJO');
  const jornadas = []; // { days, segments, calculo }

  workDaysSeq.forEach((nxt, i) => {
    const cur = i > 0 ? workDaysSeq[i - 1] : null;
    const restMinutes = cur && cur.endTime !== null && nxt.startTime !== null ? getRestBetweenDays(cur, nxt) : null;
    const umbralEmpalme = cur && cur.isInResidence ? DESCANSO_EMPALME_RESIDENCIA : DESCANSO_EMPALME_FUERA;

    if (restMinutes === null || restMinutes >= umbralEmpalme) {
      jornadas.push({ days: [nxt], segments: nxt.segments, calculo: calculateJornada(nxt.segments) });
      return;
    }

    const jornada = jornadas[jornadas.length - 1];
    if (jornada.days.length > 1) enlacesDeJornada[enlacesDeJornada.length - 1].continua = true;
    const offset = (nxt.day - jornada.days[0].day) * 24 * 60;
    jornada.days.push(nxt);
    jornada.segments = [
      ...jornada.segments,
      ...nxt.segments.map(s => ({
        ...s,
        start: s.start === null ? null : s.start + offset,
        end: s.end === null ? null : s.end + offset,
      })),
    ];
    jornada.calculo = calculateJornada(jornada.segments);
    const jornadaFusionadaMinutos = jornada.calculo.naturalMinutes;
    const mayorDedicFusionada = Math.max(0, jornadaFusionadaMinutos - MAYOR_DEDICACION_UMBRAL);

    enlacesDeJornada.push({
      dia1: cur.day,
      dia2: nxt.day,
      key1: cur.key,
      key2: nxt.key,
      descansoMinutos: restMinutes,
      umbralEmpalme,
      jornadaFusionadaMinutos,
      jornadaEfectivaFusionada: jornada.calculo.effectiveMinutes,
      mayorDedicFusionada,
      esResidencia: cur.isInResidence,
    });

    summary.totalEmpalmes++;
    violations.push({
      type: 'ENLACE_DE_JORNADA',
      severity: 'critica',
      day: cur.day,
      key: cur.key,
      dayName: cur.dayName,
      value: restMinutes,
      limit: umbralEmpalme,
      message: `Enlace de jornada días ${cur.day}-${nxt.day} (Claves ${cur.key}/${nxt.key}): descanso de ${formatMinutes(restMinutes)} inferior al mínimo de ${formatMinutes(umbralEmpalme)} para finalizar jornada. Jornada fusionada: ${formatMinutes(jornadaFusionadaMinutos)}, mayor dedicación: ${formatMinutes(mayorDedicFusionada)}`
    });
  });

  // ── PASO 2: Verificaciones por jornada ──────────────────────────────────
  for (const { days, calculo } of jornadas) {
    const day = days[0];
    const enlazada = days.length > 1;
    const etiqueta = enlazada
      ? `Días ${day.day}-${days[days.length - 1].day} (Claves ${days.map(d => d.key).join('/')}, jornada enlazada)`
      : `Día ${day.day} (Clave ${day.key})`;

    // Mayor dedicación: exceso de 9h naturales en la misma jornada (2.31)
    const mayorDedicacion = Math.max(0, calculo.naturalMinutes - MAYOR_DEDICACION_UMBRAL);
    summary.totalMayorDedicacion += mayorDedicacion;
    if (mayorDedicacion > 0 && !enlazada) { // en los enlaces ya consta en la infracción
      warnings.push({
        type: 'MAYOR_DEDICACION',
        day: day.day,
        key: day.key,
        dayName: day.dayName,
        value: mayorDedicacion,
        message: `${etiqueta}: Mayor dedicación de ${formatMinutes(mayorDedicacion)} — jornada de ${formatMinutes(calculo.naturalMinutes)} naturales, supera las 9h`
      });
    }

    // Jornada efectiva máxima diaria: 9h (2.21)
    if (calculo.effectiveMinutes > JORNADA_EFECTIVA_DIARIA_MAX) {
      const exceso = calculo.effectiveMinutes - JORNADA_EFECTIVA_DIARIA_MAX;
      const datos = {
        day: day.day,
        key: day.key,
        dayName: day.dayName,
        value: calculo.effectiveMinutes,
        limit: JORNADA_EFECTIVA_DIARIA_MAX,
        excess: exceso,
      };
      if (!enlazada && isIdaYRegreso(day.trains)) {
        warnings.push({
          ...datos,
          type: 'JORNADA_AMPLIADA_IDA_Y_REGRESO',
          message: `${etiqueta}: Jornada efectiva de ${formatMinutes(calculo.effectiveMinutes)}, por encima de 9h. Permitida por ser un turno de ida y regreso con ida de hasta 6h, si no provoca exceso en la jornada del ciclo`
        });
      } else {
        summary.jornadaEfectivaViolations++;
        violations.push({
          ...datos,
          type: 'JORNADA_EFECTIVA_MAXIMA',
          severity: 'alta',
          message: `${etiqueta}: Jornada efectiva de ${formatMinutes(calculo.effectiveMinutes)} supera las 9h máximas permitidas. Exceso: ${formatMinutes(exceso)}`
        });
      }
    }
  }

  // ── PASO 3: Descansos diarios entre jornadas ────────────────────────────
  // Aquí se mide la merma; si es infracción o no depende del ciclo (paso 5).
  const restPeriods = [];
  for (let j = 0; j < jornadas.length - 1; j++) {
    const cur = jornadas[j].days[jornadas[j].days.length - 1];
    const nxt = jornadas[j + 1].days[0];
    if (cur.endTime === null || nxt.startTime === null) continue;

    const restMinutes = getRestBetweenDays(cur, nxt);
    const descansoMinCompleto = cur.isInResidence ? DESCANSO_MIN_RESIDENCIA : DESCANSO_MIN_FUERA;
    const merma = Math.max(0, descansoMinCompleto - restMinutes);
    summary.totalMermaDescanso += merma;

    restPeriods.push({
      fromDay: cur.day,
      toDay: nxt.day,
      fromKey: cur.key,
      toKey: nxt.key,
      minutes: restMinutes,
      minutosGrafiados: restMinutes + cur.delayMinutes, // sin el retraso
      diasDescanso: monthAnalysis.filter(d => d.type === 'DESCANSO' && d.day > cur.day && d.day < nxt.day).length,
      merma,
      descansoMinCompleto,
      fromInResidence: cur.isInResidence,
    });
  }

  // ── PASO 4: Descanso entre ciclos (ciclos normales de 5 días) ───────────
  // Se identifica cada bloque de descanso ordinario (días DESCANSO) entre ciclos
  // y se aplica la tabla normativa de 4 niveles.
  let i = 0;
  while (i < monthAnalysis.length) {
    const day = monthAnalysis[i];
    if (day.type === 'DESCANSO') {
      // Encontrar inicio y fin del bloque de descanso
      let restBlockStart = i;
      let restBlockEnd = i;
      while (restBlockEnd + 1 < monthAnalysis.length && monthAnalysis[restBlockEnd + 1].type === 'DESCANSO') {
        restBlockEnd++;
      }
      const numDescansos = restBlockEnd - restBlockStart + 1;

      // Último turno antes del descanso y primer turno después
      let prevWorkDay = null;
      for (let j = restBlockStart - 1; j >= 0; j--) {
        if (monthAnalysis[j].type === 'TRABAJO') { prevWorkDay = monthAnalysis[j]; break; }
      }
      let nextWorkDay = null;
      for (let j = restBlockEnd + 1; j < monthAnalysis.length; j++) {
        if (monthAnalysis[j].type === 'TRABAJO') { nextWorkDay = monthAnalysis[j]; break; }
      }

      if (prevWorkDay && nextWorkDay && prevWorkDay.endTime !== null && nextWorkDay.startTime !== null) {
        // Tiempo total del descanso entre ciclos
        const totalRestMinutes = getRestBetweenDays(prevWorkDay, nextWorkDay);

        // Tabla normativa ciclos normales (2 descansos = 62h mínimo grafiado)
        // < 62h pero ≥ 48h → merma descanso último turno (62h - tiempo)
        // < 48h pero ≥ 38h → 1 descanso sin disfrutar
        // < 38h pero ≥ 24h → 1 descanso sin disfrutar + merma (38h - tiempo)
        // < 24h → 2 descansos sin disfrutar
        if (numDescansos >= 2) {
          if (totalRestMinutes < 1440) { // < 24h → 2 descansos no disfrutados
            summary.descansoEntreciclasViolations++;
            summary.descansosSinDisfrutar += 2;
            violations.push({
              type: 'DESCANSO_ENTRE_CICLOS',
              severity: 'critica',
              fromDay: prevWorkDay.day,
              toDay: nextWorkDay.day,
              value: totalRestMinutes,
              limit: DESCANSO_ENTRE_CICLOS_NORMAL,
              message: `Descanso entre ciclos días ${prevWorkDay.day}-${nextWorkDay.day}: ${formatMinutes(totalRestMinutes)} — menos de 24h: 2 descansos ordinarios no disfrutados. Se generan 2 descansos alternativos.`
            });
          } else if (totalRestMinutes < DESCANSO_ENTRE_CICLOS_REDUCIDO) { // < 38h → 1 descanso no disfrutado + merma
            const merma = DESCANSO_ENTRE_CICLOS_REDUCIDO - totalRestMinutes;
            summary.descansoEntreciclasViolations++;
            summary.descansosSinDisfrutar++;
            summary.totalMermaDescanso += merma;
            violations.push({
              type: 'DESCANSO_ENTRE_CICLOS',
              severity: 'critica',
              fromDay: prevWorkDay.day,
              toDay: nextWorkDay.day,
              value: totalRestMinutes,
              limit: DESCANSO_ENTRE_CICLOS_NORMAL,
              message: `Descanso entre ciclos días ${prevWorkDay.day}-${nextWorkDay.day}: ${formatMinutes(totalRestMinutes)} — 1 descanso ordinario no disfrutado + merma de ${formatMinutes(merma)} en último turno. Se genera 1 descanso alternativo.`
            });
          } else if (totalRestMinutes < 2880) { // < 48h → 1 descanso no disfrutado
            summary.descansosSinDisfrutar++;
            warnings.push({
              type: 'DESCANSO_NO_DISFRUTADO',
              fromDay: prevWorkDay.day,
              toDay: nextWorkDay.day,
              value: totalRestMinutes,
              message: `Descanso entre ciclos días ${prevWorkDay.day}-${nextWorkDay.day}: ${formatMinutes(totalRestMinutes)} — 1 descanso ordinario no disfrutado. Derecho a descanso alternativo dentro de 14 semanas.`
            });
          } else if (totalRestMinutes < DESCANSO_ENTRE_CICLOS_NORMAL) { // < 62h → merma descanso
            const merma = DESCANSO_ENTRE_CICLOS_NORMAL - totalRestMinutes;
            summary.descansoEntreciclasViolations++;
            summary.totalMermaDescanso += merma;
            violations.push({
              type: 'DESCANSO_ENTRE_CICLOS',
              severity: 'alta',
              fromDay: prevWorkDay.day,
              toDay: nextWorkDay.day,
              value: totalRestMinutes,
              limit: DESCANSO_ENTRE_CICLOS_NORMAL,
              message: `Descanso entre ciclos días ${prevWorkDay.day}-${nextWorkDay.day}: ${formatMinutes(totalRestMinutes)} — merma de ${formatMinutes(merma)} en el descanso diario del último turno del ciclo anterior.`
            });
          }
        } else if (numDescansos === 1) {
          // Ciclo reducido: mínimo 38h
          if (totalRestMinutes < 1440) { // < 24h → 1 descanso no disfrutado
            summary.descansosSinDisfrutar++;
            violations.push({
              type: 'DESCANSO_ENTRE_CICLOS_REDUCIDO',
              severity: 'critica',
              fromDay: prevWorkDay.day,
              toDay: nextWorkDay.day,
              value: totalRestMinutes,
              limit: DESCANSO_ENTRE_CICLOS_REDUCIDO,
              message: `Descanso entre ciclos reducidos días ${prevWorkDay.day}-${nextWorkDay.day}: ${formatMinutes(totalRestMinutes)} — 1 descanso ordinario no disfrutado. Se genera 1 descanso alternativo.`
            });
          } else if (totalRestMinutes < DESCANSO_ENTRE_CICLOS_REDUCIDO) { // < 38h → merma
            const merma = DESCANSO_ENTRE_CICLOS_REDUCIDO - totalRestMinutes;
            summary.descansoEntreciclasViolations++;
            summary.totalMermaDescanso += merma;
            violations.push({
              type: 'DESCANSO_ENTRE_CICLOS_REDUCIDO',
              severity: 'alta',
              fromDay: prevWorkDay.day,
              toDay: nextWorkDay.day,
              value: totalRestMinutes,
              limit: DESCANSO_ENTRE_CICLOS_REDUCIDO,
              message: `Descanso entre ciclos reducidos días ${prevWorkDay.day}-${nextWorkDay.day}: ${formatMinutes(totalRestMinutes)} — merma de ${formatMinutes(merma)} para alcanzar las 38h mínimas.`
            });
          }
        }
      }
      i = restBlockEnd + 1;
    } else {
      i++;
    }
  }

  // ── PASO 5: Ciclos ──────────────────────────────────────────────────────
  // Un ciclo son hasta 5 días de trabajo seguidos, cerrados por el descanso.
  const ciclos = [];
  let cicloActual = [];
  for (const day of monthAnalysis) {
    if (day.type === 'TRABAJO') {
      cicloActual.push(day);
      if (cicloActual.length < DIAS_CICLO_NORMAL) continue;
    }
    if (cicloActual.length > 0) ciclos.push(cicloActual);
    cicloActual = [];
  }
  if (cicloActual.length > 0) ciclos.push(cicloActual);

  const ciclosAnalysis = ciclos.map((dias, idx) => {
    const enCiclo = new Set(dias.map(d => d.day));
    // Un ciclo cortado por el cambio de mes no se puede dar por cerrado
    const completo = dias.length === DIAS_CICLO_NORMAL
      || (!dias[0].cicloEmpiezaAntes && !dias[dias.length - 1].cicloSigueDespues);

    // Jornada cíclica: efectiva de cada jornada + 50% de los viajes sin servicio que no han
    // contado ya como efectivos (2.28). Una jornada enlazada se imputa al ciclo en que empieza.
    const jornadasCiclo = jornadas.filter(j => enCiclo.has(j.days[0].day));
    const jornadaEfectivaCiclo = jornadasCiclo.reduce((s, j) => s + j.calculo.effectiveMinutes, 0);
    const ssNoComputado = jornadasCiclo.reduce((s, j) => s + j.calculo.ssNoComputado, 0);
    const ssCiclo = dias.reduce((s, d) => s + d.ssMinutes, 0);
    const jornadaCiclica = jornadaEfectivaCiclo + Math.round(ssNoComputado * 0.5);
    const maximoCiclico = dias.length * JORNADA_CICLICA_POR_DIA;
    const horasExtraMin = Math.max(0, jornadaCiclica - maximoCiclico);
    if (completo) summary.totalHorasExtraCiclo += horasExtraMin;
    else summary.horasExtraProvisionales += horasExtraMin;

    const fromDay = dias[0].day;
    const toDay = dias[dias.length - 1].day;

    // Máximo de viajes sin servicio grafiados por ciclo (2.28)
    const ssGrafiado = dias.reduce((s, d) =>
      s + d.segments.reduce((t, seg) => t + (seg.isSS ? seg.minutes - seg.delay : 0), 0), 0);
    if (ssGrafiado > SS_CICLO_MAX) {
      summary.ssCicloViolations++;
      violations.push({
        type: 'VIAJES_SIN_SERVICIO_CICLO',
        severity: 'media',
        fromDay,
        toDay,
        value: ssGrafiado,
        limit: SS_CICLO_MAX,
        excess: ssGrafiado - SS_CICLO_MAX,
        message: `Ciclo de los días ${fromDay}-${toDay}: ${formatMinutes(ssGrafiado)} de viajes sin servicio, supera el máximo de 6h por ciclo`
      });
    }

    revisarDescansosDelCiclo({ dias, enCiclo, completo, fromDay, toDay });

    return {
      idx: idx + 1,
      dias: dias.map(d => d.day),
      claves: dias.map(d => d.key),
      jornadaEfectivaCiclo,
      ssCiclo,
      ssNoComputado,
      jornadaCiclica,
      maximoCiclico,
      horasExtraMin,
      completo,
    };
  });

  // Se puede grafiar un descanso reducido (10h en residencia / 6h fuera) una vez por ciclo,
  // si los descansos diarios del ciclo respetan en conjunto sus mínimos (2.34). En el ciclo
  // normal son 60h, 42 de ellas en la residencia (2.48); en los demás se toma la suma de los
  // mínimos de cada descanso. Son reglas del gráfico: se comprueban sin contar los retrasos.
  function revisarDescansosDelCiclo({ dias, enCiclo, completo, fromDay, toDay }) {
    const periodos = restPeriods.filter(r => enCiclo.has(r.fromDay));
    const ultimoDia = dias[dias.length - 1];
    const ultimoConocido = periodos.some(r => r.fromDay === ultimoDia.day);
    const hayEnlace = enlacesDeJornada.some(e => enCiclo.has(e.dia1));

    // El último descanso diario va unido a los días de descanso, que se restan (2.49)
    const descansos = periodos.map(r => ({
      minutos: r.minutosGrafiados - r.diasDescanso * 24 * 60,
      minimo: r.descansoMinCompleto,
      enResidencia: r.fromInResidence,
    }));
    if (!ultimoConocido) { // cae en el mes siguiente: se supone que cumple su mínimo
      const minimo = ultimoDia.isInResidence ? DESCANSO_MIN_RESIDENCIA : DESCANSO_MIN_FUERA;
      descansos.push({ minutos: minimo, minimo, enResidencia: ultimoDia.isInResidence });
    }
    const suma = (lista, campo) => lista.reduce((s, d) => s + d[campo], 0);
    const total = suma(descansos, 'minutos');
    const enResidencia = suma(descansos.filter(d => d.enResidencia), 'minutos');
    const esNormal = dias.length === DIAS_CICLO_NORMAL;
    const minimoTotal = esNormal ? DESCANSO_DIARIO_CICLO_MIN : suma(descansos, 'minimo');
    const minimoResidencia = esNormal ? DESCANSO_DIARIO_CICLO_RESIDENCIA_MIN : 0;
    const respetaTotal = total >= minimoTotal && enResidencia >= minimoResidencia;
    // Solo se afirma que incumple si se conocen todos los descansos del ciclo
    const comprobable = completo && ultimoConocido && !hayEnlace;
    const incumpleTotal = comprobable && !respetaTotal;
    const detalleTotal = esNormal
      ? `los descansos diarios del ciclo suman ${formatMinutes(total)} (${formatMinutes(enResidencia)} en residencia) y el mínimo es 60h (42h en residencia)`
      : `los descansos diarios del ciclo suman ${formatMinutes(total)} y el mínimo es ${formatMinutes(minimoTotal)}`;

    let reducidosGrafiados = 0;
    let mermaInfractora = false;
    for (const r of periodos.filter(p => p.merma > 0)) {
      const lugar = r.fromInResidence ? 'residencia' : 'fuera de residencia';
      const datos = { fromDay: r.fromDay, toDay: r.toDay, value: r.minutes, limit: r.descansoMinCompleto, excess: r.merma };
      const texto = `Merma de descanso diario entre días ${r.fromDay} y ${r.toDay} (${lugar}): descanso de ${formatMinutes(r.minutes)}, faltan ${formatMinutes(r.merma)} para las ${formatMinutes(r.descansoMinCompleto)}`;

      if (r.minutosGrafiados >= r.descansoMinCompleto) {
        warnings.push({ ...datos, type: 'MERMA_POR_RETRASO', message: `${texto}. La causa el retraso, no el gráfico: no es infracción, pero suma en el cómputo mensual` });
        continue;
      }
      reducidosGrafiados++;
      if (reducidosGrafiados > 1 || incumpleTotal) {
        mermaInfractora = true;
        summary.mermasNoPermitidas++;
        const motivo = reducidosGrafiados > 1
          ? 'Solo se puede grafiar un descanso reducido por ciclo'
          : `No se puede grafiar porque ${detalleTotal}`;
        violations.push({ ...datos, type: 'MERMA_DESCANSO_DIARIO', severity: 'media', message: `${texto}. ${motivo}` });
      } else {
        const nota = completo && !hayEnlace && respetaTotal
          ? 'Permitida: es el único descanso reducido del ciclo y se respeta el descanso total'
          : 'Es el único descanso reducido del ciclo, pero no se puede comprobar el descanso total porque el ciclo sigue fuera del mes o incluye un enlace';
        warnings.push({ ...datos, type: 'MERMA_PERMITIDA', message: `${texto}. ${nota}. Suma en el cómputo mensual` });
      }
    }

    if (esNormal && incumpleTotal && !mermaInfractora) {
      violations.push({
        type: 'DESCANSO_DIARIO_CICLO',
        severity: 'media',
        fromDay,
        toDay,
        value: total,
        limit: DESCANSO_DIARIO_CICLO_MIN,
        message: `Ciclo de los días ${fromDay}-${toDay}: ${detalleTotal}`
      });
    }
  }

  // ── PASO 6: Cómputo mensual de excesos y mermas ─────────────────────────
  // Suma de los días del mes. Si el total no supera las 30h, no genera descansos (2.42).
  // Si supera las 30h → el exceso va al fondo de compensación.
  // El límite grafiado (25h) aplica en cualquier caso.
  const totalExcesoMensual = summary.totalMayorDedicacion + summary.totalMermaDescanso;

  if (totalExcesoMensual > LIMITE_MENSUAL_GRAFIADO) {
    summary.limiteMensualExceeded = true;
    violations.push({
      type: 'LIMITE_MENSUAL_EXCEDIDO',
      severity: 'critica',
      value: totalExcesoMensual,
      limit: LIMITE_MENSUAL_GRAFIADO,
      message: `Cómputo mensual: ${formatMinutes(totalExcesoMensual)} de mayor dedicación + merma supera el límite de 25h grafiado. Exceso: ${formatMinutes(totalExcesoMensual - LIMITE_MENSUAL_GRAFIADO)}`
    });
  }

  // ── PASO 7: Fondo de compensación ───────────────────────────────────────
  // Las horas extraordinarias de los ciclos cerrados se acumulan en el fondo.
  // Cada 8h acumuladas → 1 descanso compensatorio (a disfrutar en 14 semanas).
  // Si el cómputo mensual supera 30h, el exceso también va al fondo.
  let fondoCompensacion = summary.totalHorasExtraCiclo;
  if (totalExcesoMensual > LIMITE_COMPENSACION) {
    fondoCompensacion += totalExcesoMensual - LIMITE_COMPENSACION;
  }
  const descansosCompensatorios = Math.floor(fondoCompensacion / FONDO_COMPENSACION_DESCANSO);
  summary.fondoCompensacion = fondoCompensacion;
  summary.descansosCompensatorios = descansosCompensatorios;

  if (fondoCompensacion > 0) {
    warnings.push({
      type: 'FONDO_COMPENSACION',
      value: fondoCompensacion,
      message: `Fondo de compensación: ${formatMinutes(fondoCompensacion)} acumulados${descansosCompensatorios > 0 ? ` → ${descansosCompensatorios} descanso(s) compensatorio(s) generado(s) (a disfrutar en las próximas 14 semanas)` : ' (aún no se genera descanso compensatorio; se necesitan 8h)'}`
    });
  }

  if (totalExcesoMensual > 0 && totalExcesoMensual <= LIMITE_COMPENSACION) {
    warnings.push({
      type: 'COMPUTO_MENSUAL',
      value: totalExcesoMensual,
      message: `Cómputo mensual de excesos y mermas: ${formatMinutes(totalExcesoMensual)}. ${totalExcesoMensual <= LIMITE_MENSUAL_GRAFIADO ? 'Dentro del límite de 25h — no genera compensación adicional.' : `Supera las 25h pero no alcanza las 30h — el exceso de ${formatMinutes(totalExcesoMensual - LIMITE_MENSUAL_GRAFIADO)} queda acumulado.`}`
    });
  }

  return {
    violations: violations.sort((a, b) => {
      const severityOrder = { critica: 0, alta: 1, media: 2, baja: 3 };
      return (severityOrder[a.severity] ?? 3) - (severityOrder[b.severity] ?? 3);
    }),
    warnings,
    summary,
    totalExcesoMensual,
    restPeriods,
    ciclosAnalysis,
    enlacesDeJornada,
  };
};
