import { useState } from "react";

export default function SeccionColapsable({ titulo, icono, children }) {
  const [abierta, setAbierta] = useState(true);

  return (
    <div className="mb-6">
      <h2
        onClick={() => setAbierta(!abierta)}
        className="text-lg sm:text-xl font-semibold mb-3 sm:mb-4 flex items-center gap-2 cursor-pointer select-none"
      >
        <span>{abierta ? "🔽" : "▶️"}</span>
        {icono && <span>{icono}</span>}
        {titulo}
      </h2>

      <div
        className={`grid grid-cols-1 transition-all duration-300 ${
          abierta ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0"
        }`}
      >
        <div className="overflow-hidden min-h-0">{children}</div>
      </div>
    </div>
  );
}
