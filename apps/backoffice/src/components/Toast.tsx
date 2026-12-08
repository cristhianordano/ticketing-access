import { useCallback, useEffect, useState } from 'react';

/** Aviso breve de que algo se guardó. Devuelve cómo decirlo y qué dibujar. */
export function useToast() {
  const [text, setText] = useState('');
  useEffect(() => {
    if (!text) return;
    const timer = setTimeout(() => setText(''), 3000);
    return () => clearTimeout(timer);
  }, [text]);
  const say = useCallback((message: string) => setText(message), []);
  // La región existe siempre: así los lectores de pantalla anuncian el texto cuando aparece.
  const toast = (
    <div className="toast" role="status">
      {text && <span>{text}</span>}
    </div>
  );
  return [say, toast] as const;
}
