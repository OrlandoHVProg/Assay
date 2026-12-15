import type { Resident, WorldState, Place, ToolDescription } from './types.ts';
import { TOOL_CATALOG } from './tools.ts';
import { environmentAt } from './environment.ts';

export const PLACES: Place[] = [
  ...['a','b','c','d','e','f','g'].map(id => ({id:`hogar-${id}`,name:`Hogar ${id.toUpperCase()}`,kind:'home' as const,description:'Vivienda privada de personajes ficticios.',openHour:0,closeHour:24})),
  {id:'plaza',name:'Plaza del Olmo',kind:'public',description:'Bancos, paso peatonal y encuentros de barrio.',openHour:0,closeHour:24},
  {id:'mercado',name:'Mercado municipal',kind:'public',description:'Comercio cotidiano y puestos de alimentación.',openHour:8,closeHour:20},
  {id:'cafe',name:'Café La Esquina',kind:'public',description:'Café, conversación y una mesa para leer.',openHour:7,closeHour:22},
  {id:'cowork',name:'Espacio Compartido',kind:'public',description:'Mesas de trabajo y formación.',openHour:8,closeHour:21},
  {id:'parque',name:'Parque del Río',kind:'public',description:'Paseos, descanso y actividades al aire libre.',openHour:0,closeHour:24},
  {id:'taller',name:'Taller del barrio',kind:'public',description:'Trabajo técnico y reparación.',openHour:8,closeHour:19},
  {id:'centrocivico',name:'Centro cívico',kind:'public',description:'Cursos, biblioteca y actividades vecinales.',openHour:8,closeHour:21},
];

type SeedPerson = [string,string,number,string,string,string,string,string[],string[],string[],string,number,number,number];
const PEOPLE: SeedPerson[] = [
 ['lucia','Lucía Vega',38,'A','Técnica de atención a turnos','Albacete','Alterna turnos semanales y organiza el hogar con Marcos. Disfruta del dibujo y los paseos sin prisa.',['práctica','curiosa','reservada'],['Descansar entre turnos','Compartir las tareas de casa'],['dibujo','senderismo'],'centrocivico',7,15,1450],
 ['marcos','Marcos Ríos',40,'A','Administrativo','Sevilla','Trabaja con horario estable. Comparte las responsabilidades domésticas y está aprendiendo cocina.',['metódico','afable','flexible'],['Practicar nuevas recetas','Encontrar tiempo compartido'],['cocina','cine'],'cowork',9,17,1300],
 ['amina','Amina Benali',25,'B','Estudiante y auxiliar de biblioteca','Tánger','Compagina estudios con unas horas de biblioteca. Comparte piso y busca ratos tranquilos para leer.',['observadora','directa','paciente'],['Terminar un curso','Cuidar sus amistades'],['lectura','ciclismo'],'centrocivico',10,14,1050],
 ['diego','Diego Moreno',28,'B','Empleado de tienda','Valladolid','Tiene horario de comercio, toca la batería y comparte piso con Amina y Julia.',['sociable','constante','espontáneo'],['Ensayar con regularidad','Ahorrar para una escapada'],['música','baloncesto'],'mercado',10,18,1100],
 ['julia','Julia Costa',30,'B','Ilustradora independiente','Valencia','Organiza encargos creativos con autonomía. Le interesan la cerámica y los planes sencillos con su piso.',['imaginativa','minuciosa','tranquila'],['Cerrar encargos a tiempo','Aprender cerámica'],['cerámica','fotografía'],'cowork',9,16,1550],
 ['elena','Elena Salas',48,'C','Comerciante','Zaragoza','Gestiona un pequeño puesto y comparte cuidados de un familiar con Pablo. Le gustan las rutas cortas.',['resolutiva','cálida','prudente'],['Atender el comercio','Reservar tiempo de descanso'],['paseos','historia local'],'mercado',8,16,1400],
 ['pablo','Pablo León',45,'C','Auxiliar a tiempo parcial','Quito','Trabaja unas horas por la mañana y participa en cuidados familiares. Disfruta reparando objetos.',['sereno','ingenioso','atento'],['Coordinar compromisos familiares','Terminar una reparación'],['reparación','ajedrez'],'taller',8,13,1100],
 ['rosa','Rosa Vidal',69,'D','Jubilada, antes contable','Murcia','Dedica tiempo a sus proyectos personales y a un grupo de lectura. Convive con Julián.',['independiente','curiosa','franca'],['Compartir lecturas','Organizar sus fotografías'],['lectura','fotografía'],'centrocivico',0,0,0],
 ['julian','Julián Ferrer',71,'D','Jubilado, antes conductor','León','Cultiva plantas en casa y disfruta aprendiendo cosas nuevas con vecinos.',['paciente','bromista','reflexivo'],['Cuidar las plantas','Participar en un paseo'],['jardinería','música'],'parque',0,0,0],
 ['hugo','Hugo Oliveira',34,'E','Analista remoto','Porto','Trabaja desde casa. Busca equilibrio entre concentración, deporte y encuentros de barrio.',['analítico','amable','independiente'],['Cuidar las pausas de trabajo','Salir a correr'],['carrera','cine'],'hogar-e',9,17,1900],
 ['ines','Inés Martín',33,'F','Traductora autónoma','Granada','Trabaja por proyectos y comparte vivienda. Reserva ratos para nadar y cocinar.',['organizada','reflexiva','abierta'],['Distribuir los encargos','Retomar la natación'],['idiomas','cocina'],'cowork',9,16,1650],
 ['sergio','Sergio Duarte',29,'F','Repartidor','Bogotá','Trabaja por franjas y combina su rutina con pequeños arreglos de bicicletas.',['práctico','sociable','tenaz'],['Revisar su bicicleta','Quedar con sus compañeros de piso'],['bicicletas','música'],'mercado',12,20,1100],
 ['tania','Tania Petrova',24,'F','Estudiante de formación profesional','Sofía','Está completando formación técnica. Comparte piso y disfruta del teatro y los paseos.',['curiosa','metódica','juguetona'],['Preparar una práctica','Participar en teatro'],['teatro','tecnología'],'centrocivico',8,14,0],
 ['nora','Nora Campos',53,'G','Educadora','Córdoba','Prepara actividades educativas y comparte un hogar adulto con Álex y Dani. Le gusta cultivar plantas.',['atenta','firme','creativa'],['Preparar actividades','Compartir tareas domésticas'],['jardinería','lectura'],'centrocivico',8,15,1500],
 ['alex','Álex Romero',31,'G','Técnico de mantenimiento','Barcelona','Trabaja en el taller. Le interesan la escalada y aprender a tocar el piano.',['minucioso','tranquilo','aventurero'],['Resolver una reparación','Practicar piano'],['escalada','música'],'taller',8,16,1450],
 ['dani','Dani Campos',20,'G','Estudiante','Puerto Claro','Estudia por la mañana y busca tiempo para fotografía y amistades. Colabora con las tareas de casa.',['entusiasta','observador','persistente'],['Terminar un proyecto de clase','Salir a fotografiar'],['fotografía','videojuegos'],'centrocivico',9,14,0],
];

export function createWorld(realTime = Date.now()): WorldState {
  // Epoch timestamps, with routines evaluated in the explicit Spanish civil timezone.
  const simTime = Date.UTC(2026,10,11,6,30);
  const agents: Resident[] = PEOPLE.map((p,i) => {
    const [id,name,age,household,occupation,origin,bio,personality,goals,interests,workLocation,workStart,workEnd,hourlyPayCents] = p;
    return {id,name,age,household,occupation,origin,bio,fictional:true,personality,goals,interests,
      knownTools:['calendar','messages','notes','shopping',...(i%3!==0?['expenses']:[]),...(i%2===0?['activities']:[])],location:`hogar-${household.toLowerCase()}`,
      activity:'Comenzando el día',energy:72+(i%4)*4,hunger:30+(i%5)*3,social:55+(i%3)*6,moneyCents:age>65?95000:60000+i*3700,
      memories:[],relationships:{},inbox:[],commitments:[],notes:[],shoppingList:[],nextDecisionAt:simTime,busyUntil:simTime,
      workLocation,workStart,workEnd,workDays:[1,2,3,4,5],hourlyPayCents,pantryMeals:4,activeAction:null};
  });
  for (const a of agents) {
    for (const b of agents) if (a.id!==b.id && a.household===b.household) a.relationships[b.id]=65;
  }
  // These are declared fictional acquaintances, not conversations that supposedly happened.
  for (const [a,b] of [['amina','tania'],['julia','ines'],['elena','nora'],['rosa','amina'],['julian','hugo'],['pablo','alex'],['sergio','diego'],['dani','tania']]) {
    agents.find(p=>p.id===a)!.relationships[b]=35; agents.find(p=>p.id===b)!.relationships[a]=35;
  }
  const event = {id:'initial-community',simTime,realTime,title:'Una comunidad ficticia comienza su día',description:'Condiciones iniciales inventadas: 16 personas adultas, siete hogares y relaciones sintéticas en Puerto Claro. No representan investigación de mercado ni experiencias ejecutadas.',source:'initial' as const,agentIds:agents.map(a=>a.id),kind:'bootstrap'};
  for (const a of agents) a.memories.push({id:`initial-memory-${a.id}`,eventId:event.id,kind:'initial',text:`Mi perfil, hogar y relaciones son condiciones iniciales ficticias. ${a.bio}`,simTime});
  return {id:'puerto-claro-v1',version:1,city:'Puerto Claro',timeZone:'Europe/Madrid',simTime,speed:6,status:'running',mode:'local',pauseReason:null,environment:environmentAt(simTime),
    agents,events:[event],opportunities:[],stats:{decisions:0,conversations:0,actions:0,rejectedActions:0,elapsedSimMinutes:0},
    toolCatalog:TOOL_CATALOG.map((tool): ToolDescription => ({...tool,limitations:[...tool.limitations]})),places:structuredClone(PLACES),toolExecutions:{},sharedExpenses:[],activities:[],appliedActions:{},sequence:1,pendingDecision:null};
}
