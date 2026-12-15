(() => {
  'use strict';
  const params = new URLSearchParams(location.search);
  const design = params.get('desde') === 'tablero' ? 'tablero' : 'mesa';
  const id = params.get('ficha');
  const item = globalThis.AssayDemo?.open(design).get().find(entry => entry.id === id);
  const back = document.getElementById('back');
  back.href = `./${design}.html${item ? '?' + new URLSearchParams({ ficha: item.id }) : ''}`;
  if (!item?.prototype) return;

  const examples = {
    taxi: {
      field: 'Horario del trayecto',
      options: [
        ['Diurno', '12–16 €', 'Tarifa habitual y recorrido de 5 km. El intervalo incluye una espera breve.'],
        ['Nocturno', '16–21 €', 'El mismo recorrido de 5 km con un suplemento nocturno de ejemplo.'],
      ],
    },
    foros: {
      field: 'Mostrar conversaciones',
      options: [
        ['Sin leer', '2 conversaciones pendientes', 'Foro de viajes · Transporte desde el aeropuerto. Huerto · Riego al salir de viaje.'],
        ['Todas', '3 conversaciones', 'Incluye «Guía de equipaje», que ya marcaste como leída.'],
      ],
    },
    despensa: {
      field: 'Número de personas',
      options: [
        ['2 personas', 'Lentejas, zanahoria y arroz', 'El plan usa el arroz que ya tienes. Añade dos zanahorias a la compra.'],
        ['4 personas', 'Lentejas, zanahoria y arroz', 'Añade arroz y cuatro zanahorias a la compra para completar las raciones.'],
      ],
    },
    ensayo: {
      field: 'Día del ensayo',
      options: [
        ['Martes', '19:30 · Sala B', 'Disponibles las cuatro personas. La sala pide confirmación.'],
        ['Jueves', '20:00 · Sala A', 'Hay sala libre. Falta confirmar una persona.'],
      ],
    },
  };
  const sample = examples[item.id] ?? {
    field: 'Escenario',
    options: [
      ['Primera vez', 'Haz el recorrido de principio a fin', item.idea],
      ['Otra sesión', 'Repite el paso que costó más', 'Comprueba si recuerdas cómo volver y si el resultado sigue siendo claro.'],
    ],
  };
  const choice = document.getElementById('choice');
  document.getElementById('title').textContent = item.title;
  document.getElementById('choice-label').textContent = sample.field;
  sample.options.forEach(([label], index) => choice.add(new Option(label, String(index))));

  function render() {
    const [, title, detail] = sample.options[Number(choice.value)];
    document.getElementById('outcome').textContent = title;
    document.getElementById('detail').textContent = detail;
  }

  choice.addEventListener('change', render);
  document.getElementById('unavailable').hidden = true;
  document.getElementById('workspace').hidden = false;
  render();
})();
