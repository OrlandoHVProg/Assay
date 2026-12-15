/** Local fixtures shared by the fake providers and the browser walk. */
export const compareRoutes = {
  routes: {
    process: {
      effort:'Preparar una plantilla y actualizarla al inicio del turno.', revenue:'Ahorro interno sin venta directa.',
      proposal: 'Marcar cada cambio en un único cuadrante impreso.',
      behavior: 'La encargada apunta y firma el turno.', reach: 'Dos bares de la misma calle.',
      constraint: 'Quien está en casa no ve el papel.', test: 'Cambiar dos turnos a mano.', stopIf: 'Hay que volver a llamar.',
    },
    tool: {
      effort:'Configurar la hoja y mantener sus permisos.', revenue:'El restaurante podría pagar por la configuración.',
      proposal: 'Añadir una casilla de confirmación a la hoja que ya usa el equipo.',
      behavior: 'El camarero marca el cambio.', reach: 'Pedir una prueba al personal de barra.',
      constraint: 'La hoja requiere acceso.', test: 'Intercambiar turnos desde el móvil.', stopIf: 'Se queda sin confirmar.',
    },
    product: {
      effort:'Mantener cuentas, avisos y soporte para cada local.', revenue:'Probar una suscripción por local con el encargado.',
      proposal: 'Centralizar las solicitudes y el cuadrante en un servicio independiente.',
      behavior: 'El equipo deja el chat.', reach: 'Asociación local de hostelería.',
      constraint: 'Exige abandonar la herramienta actual.', test: 'Probar una semana con un local.', stopIf: 'Siguen usando el chat para los cambios.',
    },
  },
  recommendation: 'tool', recommendationReason: 'Se prueba desde la hoja actual sin migrar el cuadrante.',
};

export const prototypeScenario = {
  initialState: 'Cambio pendiente', example: 'Turno ficticio del jueves',
  task: 'Confirmar el cambio del jueves sin llamar a la encargada.', action: 'Confirmar el cambio', expected: 'Cambio confirmado',
};
