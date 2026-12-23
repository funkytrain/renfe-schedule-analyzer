# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

This is a web application for analyzing Renfe Media Distancia (Regionales) train conductor/interventor schedules and verifying regulatory compliance. The app parses CSV files containing shift data and validates compliance with Spanish railway labor regulations.

**Tech Stack**: React 18 + Vite 5 + Tailwind CSS 3 + Recharts

## Development Commands

```bash
# Install dependencies
npm install

# Start development server (Vite)
npm run dev

# Build for production
npm run build

# Preview production build
npm run preview

# Run tests (Node's built-in runner, tests/*.test.js)
npm test
```

## Architecture

### Component Structure

UI and calculations are separated:

- **[src/App.jsx](src/App.jsx)**: Main component with state, file loading, Excel/PDF export and UI
- **[src/scheduleLogic.js](src/scheduleLogic.js)**: All calculations, without React: CSV parsing, `analyzeMonth()`, `analyzePernoctas()`, `checkCompliance()`. Covered by [tests/scheduleLogic.test.js](tests/scheduleLogic.test.js)
- **[src/defaultCsv.js](src/defaultCsv.js)**: Embedded sample schedule
- **[src/SeccionColapsable.jsx](src/SeccionColapsable.jsx)**: Reusable collapsible section component
- **[src/CSVHelpModal.jsx](src/CSVHelpModal.jsx)**: Modal displaying CSV format documentation
- **[src/MarcoReguladorModal.jsx](src/MarcoReguladorModal.jsx)**: Searchable Marco Regulador viewer (text in [src/marcoReguladorData.js](src/marcoReguladorData.js))
- **[src/OnboardingTour.jsx](src/OnboardingTour.jsx)**: First-use guided tour; steps point to `data-tour` attributes
- **[src/useDarkMode.js](src/useDarkMode.js)**: Persisted dark mode
- **[src/main.jsx](src/main.jsx)**: React entry point

### Core Data Flow

1. **CSV Parsing** ([src/scheduleLogic.js](src/scheduleLogic.js)): `parseCSV()` converts CSV text into structured objects
2. **Schedule Generation** ([src/scheduleLogic.js](src/scheduleLogic.js)): `analyzeMonth()` generates monthly schedule by:
   - Rotating through shift keys (101-115)
   - Matching days using LMXJVSD patterns (L=Monday, M=Tuesday, X=Wednesday, J=Thursday, V=Friday, S=Saturday, D=Sunday)
   - Handling special patterns: "DIARIO" (daily), "LMXJV" (weekdays), "SD" (weekends)
3. **Compliance Analysis** ([src/scheduleLogic.js](src/scheduleLogic.js)): `checkCompliance()` validates against regulations
4. **Visualization**: Recharts displays metrics and violations

### Key State Management

The app uses React useState for:
- `csvData`: CSV file content (defaults to embedded sample data)
- `startingKey`: Initial shift number (101-115)
- `selectedMonth/Year`: Analysis period (`startingDay`, the weekday of day 1, is derived from it)
- `incidenciaOverrides`: Manual shift substitutions for incident days
- `delayOverrides`: Additional delay minutes per day

### Critical Business Logic

**Time Calculations** ([src/scheduleLogic.js](src/scheduleLogic.js)):
- `parseTime()`: Converts "HH:MM" → minutes since midnight
- `calculateJornada()`: Effective time of a shift (or several linked shifts): services, gaps <90min between services, and every wait/SS except the longest one
- `getShiftSegments()`: Places a shift's services on a continuous timeline; times after midnight exceed 1440

**Regulatory Limits** ([src/scheduleLogic.js](src/scheduleLogic.js)):
- Daily max effective work: 9h (540min)
- No natural-hours maximum per shift; above 9h it is "mayor dedicación" (2.31)
- Cyclic workday: 7h 13min per work day (433min, III Convenio: 1,536h / 213 days). Provisional: the Marco (2.41) says 8h, pending confirmation with the union
- SS maximum: 6h per cycle
- Daily rests per normal cycle: 60h, 42h of them in residence; one reduced rest per cycle allowed
- Rest between normal cycles: 62h (3720min)
- Rest between reduced cycles: 38h (2280min)
- Monthly overtime limit: 25h (1500min) for "mayor dedicación" + "merma"

**CSV Structure** (documented in [src/CSVHelpModal.jsx](src/CSVHelpModal.jsx)):
- **CLAVE**: Shift number (101-115)
- **LMXJVSD**: Days of circulation pattern
- **PRES/SAL**: Service start time
- **LLEG/DEJ**: Service end time
- **SERV**: Service type (T=train, SS=deadhead, AUX=auxiliary, TAXI=taxi)
- **FJ**: HOTEL flag for overnight stays
- **DESDE/HASTA**: Origin/destination stations
- **N_CIRC**: Train number (or "DESCANSO" for rest days, "INCIDENCIAS" for incident shifts)

### Special Handling

**INCIDENCIAS** (`analyzeMonth()`):
- Rows with `DESDE === 'INCIDENCIAS'` represent incident shifts (8h fixed duration)
- Can be overridden to use different shift keys via `incidenciaOverrides` state

**Hotel Logic** (`analyzeMonth()`):
- `FJ === 'HOTEL'` marks overnight stays away from residence
- Affects rest period compliance calculations

**Day Rotation** (`analyzeMonth()`):
- Algorithm cycles through shift keys day-by-day
- Automatically increments key when moving to next day
- Wraps from 115 back to 101

## Code Modification Guidelines

### When modifying compliance logic:
- Regulatory constants are defined above `checkCompliance` in [src/scheduleLogic.js](src/scheduleLogic.js)
- Violations are categorized by severity: 'critica', 'alta', 'media', 'baja'
- Run `npm test`, and test with the default CSV data ([src/defaultCsv.js](src/defaultCsv.js))

### When adding features:
- This is a single-user, client-side app with no backend
- All state is transient (resets on page reload)
- CSV processing must handle malformed data gracefully
- The UI is responsive (mobile-first with Tailwind)

### When debugging time calculations:
- All times are stored as minutes since midnight
- Overnight shifts (end < start) add 24*60 to duration
- The "adjusted effective time" includes the waiting time rule - don't confuse with raw effective time

## Deployment

**Vercel** (configured for Vite):
```bash
npm i -g vercel
vercel
```

Or import GitHub repo directly in Vercel dashboard (auto-detects Vite configuration).

## Spanish Labor Regulations Context

This app enforces collective bargaining agreement rules for Spanish railway conductors. Key concepts:

- **Mayor dedicación**: Overtime when the natural shift exceeds 9h (540min)
- **Merma de descanso**: Rest period reduction penalties
- **Empalme**: Consecutive shift with insufficient rest
- **Pernocta**: Overnight stay (affects rest calculations)
- **Jornada efectiva**: Effective work time (excludes travel between stations)

Do not modify regulatory thresholds without consulting the source labor agreement documentation.
