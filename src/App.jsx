import { BrowserRouter, Routes, Route } from "react-router-dom";

import Login from "./pages/Login";
import Formulario from "./pages/Formulario";
import Dashboard from "./pages/Dashboard";
import Trabajadores from "./pages/trabajadores";
import Veiculos from "./pages/Vehiculos";
import ControlCombustible from "./pages/combustible";
import Permisos from "./pages/Permisos";
import { ModuloProtegido } from "./hooks/usePermisos.jsx";

function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<Login />} />
        <Route path="/formulario" element={<Formulario />} />
        <Route path="/dashboard" element={<Dashboard />} />

        {/* Solo el administrador (la propia pantalla lo verifica) */}
        <Route path="/permisos" element={<Permisos />} />

        {/* Estas secciones el administrador puede ocultarlas a los trabajadores */}
        <Route
          path="/trabajadores"
          element={
            <ModuloProtegido modulo="trabajadores">
              <Trabajadores />
            </ModuloProtegido>
          }
        />
        <Route
          path="/Vehículos"
          element={
            <ModuloProtegido modulo="vehiculos">
              <Veiculos />
            </ModuloProtegido>
          }
        />
        <Route
          path="/combustible"
          element={
            <ModuloProtegido modulo="combustible">
              <ControlCombustible />
            </ModuloProtegido>
          }
        />
      </Routes>
    </BrowserRouter>
  );
}

export default App;