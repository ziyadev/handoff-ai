import type { AppDefinition } from "@handoff/backend/convex/appModel";
import { translateText } from "@handoff/backend/convex/appModel";

/**
 * Handoff's own words inside an app (the components' buttons, hints and
 * errors, not the agent's texts): in the app's current language. Built in
 * for a few languages; for another one, the app's own translations of the
 * English word are used, else English.
 */
const ENGLISH = {
  moveTo: "Move to",
  dragCard: "Drag {title}",
  dragHint:
    "To move a card with the keyboard: press space or enter to pick it up, the arrow keys to move it to another column, space or enter to drop it, escape to cancel.",
  dragPicked: "Picked up {title}.",
  dragOver: "Over {column}.",
  dragDropped: "{title} moved to {column}.",
  dragCancelled: "Move cancelled.",
  back: "Back",
  breadcrumb: "Where you are",
  pages: "App pages",
  optional: "(optional)",
  add: "Add",
  added: "Added.",
  fillIn: "Fill in {fields}.",
  required: "This is required.",
  invalidEmail: "Enter an email address like name@example.com.",
  invalidPhone: "Enter a phone number, like +1 555 0100.",
  invalidNumber: "Enter a number.",
  invalidDate: "Enter a date.",
  invalidChoice: "Pick one of the options.",
  invalid: "Check this.",
  couldntAdd: "Couldn't add it. Try again.",
  choose: "Choose…",
  yes: "Yes",
  no: "No",
  nothingYet: "Nothing here yet.",
  noMatches: "Nothing matches.",
  records: "Records",
  newEntry: "New entry",
  addedColumn: "Added",
  changedColumn: "Changed",
  total: "Total",
  aggAvg: "Avg",
  aggMin: "Min",
  aggMax: "Max",
  aggCount: "Count",
  pickAll: "Select all",
  pick: "Select",
  selected: "{count} selected",
  clear: "Clear",
  actions: "Actions",
  search: "Search…",
  columns: "Columns",
  previous: "Previous",
  next: "Next",
  page: "Page {page} of {pages}",
  language: "Language",
  emptyTitle: "No {label} yet",
  emptyText: "Add the first one here, or ask an agent to fill it in.",
  addFirst: "Add the first one",
  askFill: "Ask an agent to fill it",
  remove: "Remove",
  cancel: "Cancel",
  cantUndo: "This can't be undone.",
} as const;

export type AppWord = keyof typeof ENGLISH;
type Words = Record<AppWord, string>;

const ARABIC: Words = {
  moveTo: "نقل إلى",
  dragCard: "اسحب {title}",
  dragHint:
    "لنقل بطاقة بلوحة المفاتيح: اضغط مسافة أو إدخال لالتقاطها، ثم الأسهم لنقلها إلى عمود آخر، ثم مسافة أو إدخال لإفلاتها، أو Escape للإلغاء.",
  dragPicked: "تم التقاط {title}.",
  dragOver: "فوق {column}.",
  dragDropped: "نُقلت {title} إلى {column}.",
  dragCancelled: "أُلغي النقل.",
  back: "رجوع",
  breadcrumb: "موقعك",
  pages: "صفحات التطبيق",
  optional: "(اختياري)",
  add: "إضافة",
  added: "تمت الإضافة.",
  fillIn: "املأ {fields}.",
  required: "هذا الحقل مطلوب.",
  invalidEmail: "أدخل بريدًا إلكترونيًا مثل name@example.com.",
  invalidPhone: "أدخل رقم هاتف، مثل ‎+966 55 123 4567.",
  invalidNumber: "أدخل رقمًا.",
  invalidDate: "أدخل تاريخًا.",
  invalidChoice: "اختر أحد الخيارات.",
  invalid: "تحقق من هذا الحقل.",
  couldntAdd: "تعذرت الإضافة. حاول مرة أخرى.",
  choose: "اختر…",
  yes: "نعم",
  no: "لا",
  nothingYet: "لا يوجد شيء بعد.",
  noMatches: "لا توجد نتائج مطابقة.",
  records: "السجلات",
  newEntry: "إدخال جديد",
  addedColumn: "أضيف",
  changedColumn: "عُدّل",
  total: "المجموع",
  aggAvg: "المتوسط",
  aggMin: "الأدنى",
  aggMax: "الأعلى",
  aggCount: "العدد",
  pickAll: "تحديد الكل",
  pick: "تحديد",
  selected: "تم تحديد {count}",
  clear: "إلغاء التحديد",
  actions: "إجراءات",
  search: "بحث…",
  columns: "الأعمدة",
  previous: "السابق",
  next: "التالي",
  page: "صفحة {page} من {pages}",
  language: "اللغة",
  emptyTitle: "لا توجد {label} بعد",
  emptyText: "أضف أول إدخال هنا، أو اطلب من وكيل أن يملأه.",
  addFirst: "أضف الأول",
  askFill: "اطلب من وكيل ملأه",
  remove: "حذف",
  cancel: "إلغاء",
  cantUndo: "لا يمكن التراجع عن هذا.",
};

const FRENCH: Words = {
  moveTo: "Déplacer vers",
  dragCard: "Faire glisser {title}",
  dragHint:
    "Pour déplacer une carte au clavier : appuyez sur espace ou entrée pour la prendre, sur les flèches pour la mettre dans une autre colonne, sur espace ou entrée pour la déposer, sur Échap pour annuler.",
  dragPicked: "{title} prise.",
  dragOver: "Au-dessus de {column}.",
  dragDropped: "{title} déplacée vers {column}.",
  dragCancelled: "Déplacement annulé.",
  back: "Retour",
  breadcrumb: "Vous êtes ici",
  pages: "Pages de l’app",
  optional: "(facultatif)",
  add: "Ajouter",
  added: "Ajouté.",
  fillIn: "Remplissez {fields}.",
  required: "Ce champ est obligatoire.",
  invalidEmail: "Saisissez une adresse e-mail comme nom@exemple.com.",
  invalidPhone: "Saisissez un numéro de téléphone, comme +33 6 12 34 56 78.",
  invalidNumber: "Saisissez un nombre.",
  invalidDate: "Saisissez une date.",
  invalidChoice: "Choisissez une des options.",
  invalid: "Vérifiez ce champ.",
  couldntAdd: "Impossible d'ajouter. Réessayez.",
  choose: "Choisir…",
  yes: "Oui",
  no: "Non",
  nothingYet: "Rien pour l'instant.",
  noMatches: "Aucun résultat.",
  records: "Enregistrements",
  newEntry: "Nouvelle entrée",
  addedColumn: "Ajouté",
  changedColumn: "Modifié",
  total: "Total",
  aggAvg: "Moy.",
  aggMin: "Min",
  aggMax: "Max",
  aggCount: "Nombre",
  pickAll: "Tout sélectionner",
  pick: "Sélectionner",
  selected: "{count} sélectionné(s)",
  clear: "Effacer",
  actions: "Actions",
  search: "Rechercher…",
  columns: "Colonnes",
  previous: "Précédent",
  next: "Suivant",
  page: "Page {page} sur {pages}",
  language: "Langue",
  emptyTitle: "Aucun élément ({label}) pour l'instant",
  emptyText: "Ajoutez le premier ici, ou demandez à un agent de le remplir.",
  addFirst: "Ajouter le premier",
  askFill: "Demander à un agent de le remplir",
  remove: "Supprimer",
  cancel: "Annuler",
  cantUndo: "Cette action est irréversible.",
};

const SPANISH: Words = {
  moveTo: "Mover a",
  dragCard: "Arrastrar {title}",
  dragHint:
    "Para mover una tarjeta con el teclado: pulsa espacio o intro para tomarla, las flechas para llevarla a otra columna, espacio o intro para soltarla y Escape para cancelar.",
  dragPicked: "{title} tomada.",
  dragOver: "Sobre {column}.",
  dragDropped: "{title} movida a {column}.",
  dragCancelled: "Movimiento cancelado.",
  back: "Atrás",
  breadcrumb: "Dónde estás",
  pages: "Páginas de la app",
  optional: "(opcional)",
  add: "Añadir",
  added: "Añadido.",
  fillIn: "Rellena {fields}.",
  required: "Este campo es obligatorio.",
  invalidEmail: "Escribe un correo como nombre@ejemplo.com.",
  invalidPhone: "Escribe un número de teléfono, como +34 612 345 678.",
  invalidNumber: "Escribe un número.",
  invalidDate: "Escribe una fecha.",
  invalidChoice: "Elige una de las opciones.",
  invalid: "Revisa este campo.",
  couldntAdd: "No se pudo añadir. Inténtalo de nuevo.",
  choose: "Elegir…",
  yes: "Sí",
  no: "No",
  nothingYet: "Aún no hay nada.",
  noMatches: "Sin resultados.",
  records: "Registros",
  newEntry: "Nueva entrada",
  addedColumn: "Añadido",
  changedColumn: "Cambiado",
  total: "Total",
  aggAvg: "Prom.",
  aggMin: "Mín.",
  aggMax: "Máx.",
  aggCount: "Cantidad",
  pickAll: "Seleccionar todo",
  pick: "Seleccionar",
  selected: "{count} seleccionados",
  clear: "Borrar",
  actions: "Acciones",
  search: "Buscar…",
  columns: "Columnas",
  previous: "Anterior",
  next: "Siguiente",
  page: "Página {page} de {pages}",
  language: "Idioma",
  emptyTitle: "Aún no hay {label}",
  emptyText: "Añade el primero aquí, o pide a un agente que lo rellene.",
  addFirst: "Añadir el primero",
  askFill: "Pedir a un agente que lo rellene",
  remove: "Eliminar",
  cancel: "Cancelar",
  cantUndo: "No se puede deshacer.",
};

const BUILT_IN: Record<string, Words> = {
  en: ENGLISH,
  ar: ARABIC,
  fr: FRENCH,
  es: SPANISH,
};

const PLACEHOLDER = /\{(?<name>\w+)\}/gu;

export type WordOf = (
  key: AppWord,
  vars?: Record<string, string | number>
) => string;

/** Handoff's words in `code` for this app (see the top of this file). */
export const appWords = (app: AppDefinition, code: string | null): WordOf => {
  const base = code?.split("-")[0]?.toLowerCase() ?? "en";
  const built = BUILT_IN[base];
  return (key, vars) => {
    const english = ENGLISH[key];
    const text = built?.[key] ?? translateText(app, code, english);
    return text.replace(PLACEHOLDER, (whole, name: string) =>
      vars && name in vars ? String(vars[name]) : whole
    );
  };
};

/** Whether `code` is English (the words' own language) or absent. */
export const isEnglish = (code: string | null): boolean =>
  !code || code.split("-")[0]?.toLowerCase() === "en";

const STORAGE_PREFIX = "handoff:app-language:";

/** The language a person last picked for an app, on this device. */
export const savedLanguage = (key: string): string | null => {
  try {
    return window.localStorage.getItem(`${STORAGE_PREFIX}${key}`);
  } catch {
    return null;
  }
};

export const saveLanguage = (key: string, code: string): void => {
  try {
    window.localStorage.setItem(`${STORAGE_PREFIX}${key}`, code);
  } catch {
    // Private mode: the choice lasts until the page closes.
  }
};
