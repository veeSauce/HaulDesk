export type LoadBoardGroup = "public" | "free" | "paid";
export type LoadBoardAccess = "public" | "login" | "dat";

export type LoadBoard = {
  id: string;
  name: string;
  url: string;
  registerUrl: string;
  loginUrl: string;
  group: LoadBoardGroup;
  tier: string;
  access: LoadBoardAccess;
  registerNote: string;
  scoutId?: string;
};

export const LOAD_BOARD_GROUPS: Array<{ id: LoadBoardGroup; label: string }> = [
  { id: "public", label: "Open Public" },
  { id: "free", label: "Free / Free Tier" },
  { id: "paid", label: "Paid / Subscription" },
];

export const LOAD_BOARDS: LoadBoard[] = [
  {
    id: "trulos",
    name: "Trulos",
    url: "https://www.trulos.com/",
    registerUrl: "https://www.trulos.com/",
    loginUrl: "https://www.trulos.com/",
    group: "public",
    tier: "Free",
    access: "public",
    registerNote: "Trulos public freight search does not need a login.",
    scoutId: "trulos",
  },
  {
    id: "tql",
    name: "TQL",
    url: "https://www.tql.com/",
    registerUrl: "https://carrierdashboard.tql.com/",
    loginUrl: "https://carrierdashboard.tql.com/",
    group: "public",
    tier: "Free Carrier/Guest",
    access: "public",
    registerNote: "TQL guest search is free. A carrier login is only needed for broker contact.",
    scoutId: "tql",
  },
  {
    id: "freightfinder",
    name: "FreightFinder",
    url: "https://www.freightfinder.com/",
    registerUrl: "https://www.freightfinder.com/",
    loginUrl: "https://www.freightfinder.com/database/search/city-radius",
    group: "public",
    tier: "Free",
    access: "public",
    registerNote: "FreightFinder advertises a free public search with no account.",
  },
  {
    id: "trucksmarter",
    name: "TruckSmarter",
    url: "https://www.trucksmarter.com/",
    registerUrl: "https://app.trucksmarter.com/signup",
    loginUrl: "https://app.trucksmarter.com/login",
    group: "free",
    tier: "Free",
    access: "login",
    registerNote: "TruckSmarter is free. Don't have an account yet? Sign up as a carrier on the official site, then come back to sign in.",
  },
  {
    id: "truckerpath",
    name: "Trucker Path (TruckLoads)",
    url: "https://truckerpath.com/",
    registerUrl: "https://truckerpath.com/truckloads/free-load-board",
    loginUrl: "https://loadboard.truckerpath.com/",
    group: "free",
    tier: "Free Tier",
    access: "login",
    registerNote: "Trucker Path TruckLoads has a free tier. Register on the official site, then come back to sign in.",
  },
  {
    id: "directfreight",
    name: "Direct Freight",
    url: "https://www.directfreight.com/",
    registerUrl: "https://www.directfreight.com/home/user/account",
    loginUrl: "https://www.directfreight.com/home/user/login",
    group: "free",
    tier: "Free Tier",
    access: "login",
    registerNote: "Direct Freight has a free tier. Register on the official site, then come back to sign in.",
  },
  {
    id: "doft",
    name: "DOFT",
    url: "https://doft.com/",
    registerUrl: "https://loadboard.doft.com/signup",
    loginUrl: "https://loadboard.doft.com/",
    group: "free",
    tier: "Free Search",
    access: "login",
    registerNote: "DOFT offers free search after registration. Create the account on the official site, then come back to sign in.",
  },
  {
    id: "justtracking",
    name: "Just Tracking",
    url: "https://justtracking.net/",
    registerUrl: "https://justtracking.net/sign-up",
    loginUrl: "https://justtracking.net/",
    group: "free",
    tier: "Free",
    access: "login",
    registerNote: "Just Tracking is free. Register on the official site, then come back to sign in.",
  },
  {
    id: "amazonrelay",
    name: "Amazon Relay",
    url: "https://relay.amazon.com/",
    registerUrl: "https://relay.amazon.com/get-started",
    loginUrl: "https://relay.amazon.com/",
    group: "free",
    tier: "Free · Carrier Approval",
    access: "login",
    registerNote: "Amazon Relay is free for approved carriers. Apply on the official Relay site. HaulDesk cannot complete carrier approval.",
  },
  {
    id: "uberfreight",
    name: "Uber Freight",
    url: "https://www.uberfreight.com/",
    registerUrl: "https://www.uberfreight.com/en-US/carriers",
    loginUrl: "https://www.uberfreight.com/",
    group: "free",
    tier: "Free · Carrier Approval",
    access: "login",
    registerNote: "Uber Freight is free for approved carriers. Apply on the official Uber Freight site. HaulDesk cannot complete carrier approval.",
  },
  {
    id: "truckertools",
    name: "Trucker Tools",
    url: "https://www.truckertools.com/",
    registerUrl: "https://bookaload.truckertools.com/signup",
    loginUrl: "https://bookaload.truckertools.com/loads",
    group: "free",
    tier: "Free",
    access: "login",
    registerNote: "Trucker Tools is free. Register on the official site, then come back to sign in.",
  },
  {
    id: "dat",
    name: "DAT One",
    url: "https://one.dat.com/",
    registerUrl: "https://one.dat.com/",
    loginUrl: "https://one.dat.com/search-loads",
    group: "paid",
    tier: "Paid",
    access: "dat",
    registerNote: "DAT One is a paid subscription. Sign in with the existing DAT One login.",
    scoutId: "dat",
  },
  {
    id: "l123",
    name: "123Loadboard",
    url: "https://www.123loadboard.com/",
    registerUrl: "https://www.123loadboard.com/signup/",
    loginUrl: "https://www.123loadboard.com/login/",
    group: "paid",
    tier: "Preview / Login",
    access: "login",
    registerNote: "123Loadboard public pages are a preview. A login is required for full board access and broker contact.",
    scoutId: "l123",
  },
  {
    id: "truckstop",
    name: "Truckstop",
    url: "https://truckstop.com/",
    registerUrl: "https://checkout.truckstop.com/?accountType=Carrier",
    loginUrl: "https://truckstop.com/login/",
    group: "paid",
    tier: "Login",
    access: "login",
    registerNote: "Truckstop requires a login. Register or sign in on the official site.",
  },
];

export function loadBoardById(id: string): LoadBoard | undefined {
  return LOAD_BOARDS.find((board) => board.id === id);
}
