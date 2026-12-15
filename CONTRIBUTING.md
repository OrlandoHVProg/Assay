# Contribuir a Assay

Describe el problema, el comportamiento esperado y una forma breve de reproducirlo. Para proponer cambios usa una rama en tu copia y abre una solicitud de incorporación contra `main`. Al aportar código aceptas distribuir tus cambios bajo [AGPL-3.0-only](LICENSE).

- Utiliza ejemplos inventados. No subas bases, credenciales, notas, capturas de instalaciones personales ni respuestas reales de terceros.
- Incluye pruebas de los casos nuevos, también cuando el proveedor no devuelve datos. Simula las respuestas de red y de IA.
- En cambios visuales revisa teclado, pantallas estrechas y movimiento reducido. En conectores documenta el origen, los límites y los permisos.
- Ejecuta las comprobaciones del [README](README.md) desde una copia limpia. Las cadenas de la interfaz usan `trUI` con el texto de origen en español y su equivalente en `public/english.js`. Conserva los identificadores, las citas y el texto del usuario.

Mantén separadas las citas originales, las inferencias y las observaciones manuales. Un cambio de modelo no debe convertir resultados sintéticos en pruebas de mercado.

## Contributing to Assay

Describe the problem, expected behavior and steps to reproduce it. Open a pull request against `main` from your fork. Contributions are licensed under [AGPL-3.0-only](LICENSE).

- Use synthetic examples. Keep credentials, databases, personal screenshots and third-party data out of Git.
- Test the new behavior and empty responses. Simulate AI and network calls. Document connector permissions and rate limits.
- Wrap visible copy in `trUI` with a Spanish source string and add its English equivalent in `public/english.js`. Preserve identifiers, quotes and user content. Check keyboard navigation, narrow screens and reduced motion.
- Run the [development checks](README.en.md#development). Keep original evidence, inference and manual observations separate. Simulated responses cannot validate demand.
