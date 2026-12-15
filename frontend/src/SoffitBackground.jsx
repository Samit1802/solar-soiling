import { useEffect, useRef } from "react";
import { initSoffitCanvas } from "./soffitShader";

export function SoffitBackground() {
  const canvasRef = useRef(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    return initSoffitCanvas(canvas);
  }, []);

  return (
    <canvas
      ref={canvasRef}
      id="gl"
      aria-hidden="true"
      className="fixed inset-0 w-screen h-screen block pointer-events-none z-0"
    />
  );
}
