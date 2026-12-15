import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import './swirlCursor.css'
import App from './App.jsx'
import { initSwirlCursor } from './swirlCursor.js'

initSwirlCursor(document.body)

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
