import type { AppAccent, AppIcon } from "@handoff/backend/convex/appModel";
import { APP_ICONS } from "@handoff/backend/convex/appModel";
import {
  Activity01Icon,
  Add01Icon,
  Airplane01Icon,
  Analytics01Icon,
  ArrowRight01Icon,
  Award01Icon,
  BatteryFullIcon,
  BookOpen01Icon,
  Briefcase01Icon,
  Building01Icon,
  Calendar03Icon,
  Camera01Icon,
  Car01Icon,
  ChartLineData01Icon,
  Chatting01Icon,
  CheckListIcon,
  CheckmarkCircle02Icon,
  Clock01Icon,
  Coffee01Icon,
  ComputerIcon,
  CpuIcon,
  DashboardSquare01Icon,
  Database01Icon,
  DeliveryTruck01Icon,
  Dumbbell01Icon,
  Folder01Icon,
  GiftIcon,
  Globe02Icon,
  GraduationScrollIcon,
  HardDriveIcon,
  HeartIcon,
  Home01Icon,
  Invoice01Icon,
  LaptopIcon,
  Leaf01Icon,
  Location01Icon,
  Mail01Icon,
  Megaphone01Icon,
  Message01Icon,
  Money01Icon,
  MusicNote01Icon,
  Note01Icon,
  Package01Icon,
  PawPrintIcon,
  PieChartIcon,
  Plant01Icon,
  QrCodeIcon,
  Restaurant01Icon,
  Rocket01Icon,
  School01Icon,
  Search01Icon,
  Settings01Icon,
  ShoppingCart01Icon,
  SparklesIcon,
  StarIcon,
  Store01Icon,
  Sun01Icon,
  Tag01Icon,
  Target01Icon,
  Task01Icon,
  Ticket01Icon,
  UserGroupIcon,
  UserIcon,
  Wallet01Icon,
  Wrench01Icon,
} from "@hugeicons/core-free-icons";
import { cn } from "cn";
import type { AppIcon as IconData } from "#/components/ui/icon.tsx";
import { Icon } from "#/components/ui/icon.tsx";

// The icons apps may use (appModel APP_ICONS), as Handoff's Hugeicons, and
// the app's tile: its icon on a tint of its accent (DESIGN.md: tinted
// tiles, never solid fills).

export const APP_ICON_GLYPHS: Record<AppIcon, IconData> = {
  activity: Activity01Icon,
  analytics: Analytics01Icon,
  award: Award01Icon,
  battery: BatteryFullIcon,
  book: BookOpen01Icon,
  briefcase: Briefcase01Icon,
  building: Building01Icon,
  calendar: Calendar03Icon,
  camera: Camera01Icon,
  car: Car01Icon,
  cart: ShoppingCart01Icon,
  chart: ChartLineData01Icon,
  chat: Chatting01Icon,
  check: CheckmarkCircle02Icon,
  checklist: CheckListIcon,
  clock: Clock01Icon,
  coffee: Coffee01Icon,
  computer: ComputerIcon,
  cpu: CpuIcon,
  dashboard: DashboardSquare01Icon,
  database: Database01Icon,
  dumbbell: Dumbbell01Icon,
  folder: Folder01Icon,
  gift: GiftIcon,
  globe: Globe02Icon,
  graduation: GraduationScrollIcon,
  heart: HeartIcon,
  home: Home01Icon,
  invoice: Invoice01Icon,
  laptop: LaptopIcon,
  leaf: Leaf01Icon,
  location: Location01Icon,
  mail: Mail01Icon,
  megaphone: Megaphone01Icon,
  message: Message01Icon,
  money: Money01Icon,
  music: MusicNote01Icon,
  note: Note01Icon,
  package: Package01Icon,
  paw: PawPrintIcon,
  "pie-chart": PieChartIcon,
  plane: Airplane01Icon,
  plant: Plant01Icon,
  plus: Add01Icon,
  qr: QrCodeIcon,
  restaurant: Restaurant01Icon,
  rocket: Rocket01Icon,
  school: School01Icon,
  search: Search01Icon,
  settings: Settings01Icon,
  sparkles: SparklesIcon,
  star: StarIcon,
  storage: HardDriveIcon,
  store: Store01Icon,
  sun: Sun01Icon,
  tag: Tag01Icon,
  target: Target01Icon,
  tasks: Task01Icon,
  ticket: Ticket01Icon,
  truck: DeliveryTruck01Icon,
  user: UserIcon,
  users: UserGroupIcon,
  wallet: Wallet01Icon,
  wrench: Wrench01Icon,
};

const ICON_NAMES = new Set<string>(APP_ICONS);

/** An icon by name; an unknown name (an old card) falls back to the arrow. */
export const glyphOf = (name: string | undefined): IconData =>
  name && ICON_NAMES.has(name)
    ? APP_ICON_GLYPHS[name as AppIcon]
    : ArrowRight01Icon;

const ACCENT_VAR: Record<AppAccent, string> = {
  brand: "var(--brand)",
  green: "var(--green)",
  amber: "var(--amber)",
  red: "var(--red)",
  blue: "var(--blue)",
  violet: "var(--violet)",
  teal: "var(--teal)",
  rose: "var(--rose)",
  orange: "var(--orange)",
  gray: "var(--gray)",
};

export const accentVar = (accent: string | undefined): string =>
  ACCENT_VAR[(accent ?? "brand") as AppAccent] ?? ACCENT_VAR.brand;

const TILE_SIZES = {
  sm: "size-7 rounded-md [&_svg]:size-3.5",
  md: "size-10 rounded-lg [&_svg]:size-5",
  lg: "size-12 rounded-xl [&_svg]:size-6",
} as const;

/** An app's icon on a tint of its accent. */
export const AppIconTile = ({
  accent,
  className,
  icon,
  size = "md",
}: {
  accent: string | undefined;
  className?: string;
  icon: string | undefined;
  size?: keyof typeof TILE_SIZES;
}) => (
  <span
    className={cn(
      "grid shrink-0 place-items-center bg-[color-mix(in_oklch,var(--c)_15%,transparent)] text-[color-mix(in_oklch,var(--c)_80%,var(--foreground))]",
      TILE_SIZES[size],
      className
    )}
    data-app-icon={icon}
    style={{ "--c": accentVar(accent) } as React.CSSProperties}
  >
    <Icon icon={glyphOf(icon)} />
  </span>
);
