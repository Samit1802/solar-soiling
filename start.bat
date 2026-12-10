@echo off
start "SolarClean Backend (FastAPI)" cmd /k "D: && cd D:\solar-soiling && .\venv\Scripts\activate.bat && uvicorn api.main:app --reload"
start "SolarClean Frontend (React)" cmd /k "D: && cd D:\solar-soiling\frontend && npm run dev"
timeout /t 3 /nobreak >nul
start http://localhost:5173
