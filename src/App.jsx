import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";

import Login from "./pages/Login";
import Formulario from "./pages/Formulario";
import Dashboard from "./pages/Dashboard";
import Trabajadores from "./pages/trabajadores";
import Vehiculos from "./pages/Vehiculos";
import ControlCombustible from "./pages/combustible";
import Productos from "./pages/Productos";
import Permisos from "./pages/Permisos";
import RutaProtegida from "./components/RutaProtegida.jsx";
import EstadoConexion from "./components/EstadoConexion.jsx";
import { ModuloProtegido } from "./hooks/usePermisos.jsx";

function App() {
  return (
    <BrowserRouter>
      <EstadoConexion />
      <Routes>
        {/* Pública */}
        <Route path="/" element={<Login />} />
        <Route path="/formulario" element={<Formulario />} />

        {/* Requiere haber iniciado sesión */}
        <Route
          path="/dashboard"
          element={
            <RutaProtegida>
              <Dashboard />
            </RutaProtegida>
          }
        />

        {/* Solo el administrador (la propia pantalla lo verifica) */}
        <Route
          path="/permisos"
          element={
            <RutaProtegida>
              <Permisos />
            </RutaProtegida>
          }
        />

        {/* Estas secciones el administrador puede ocultarlas a los trabajadores */}
        <Route
          path="/trabajadores"
          element={
            <RutaProtegida>
              <ModuloProtegido modulo="trabajadores">
                <Trabajadores />
              </ModuloProtegido>
            </RutaProtegida>
          }
        />
        <Route
          path="/vehiculos"
          element={
            <RutaProtegida>
              <ModuloProtegido modulo="vehiculos">
                <Vehiculos />
              </ModuloProtegido>
            </RutaProtegida>
          }
        />
        {/* Compatibilidad: la ruta antigua con tilde redirige a la nueva */}
        <Route path="/Vehículos" element={<Navigate to="/vehiculos" replace />} />
        <Route
          path="/combustible"
          element={
            <RutaProtegida>
              <ModuloProtegido modulo="combustible">
                <ControlCombustible />
              </ModuloProtegido>
            </RutaProtegida>
          }
        />
        <Route
          path="/productos"
          element={
            <RutaProtegida>
              <ModuloProtegido modulo="productos">
                <Productos />
              </ModuloProtegido>
            </RutaProtegida>
          }
        />
      </Routes>
    </BrowserRouter>
  );
}

export default App;