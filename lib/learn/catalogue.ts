/**
 * The Learn catalogue (spec §12) as plain data. This file is the source of
 * truth: scripts/build-learn-seed.mts generates the course, lesson, quiz and
 * answer-key rows in supabase/migrations/20261202001650_learn_content.sql
 * from it, so live mode and demo mode teach exactly the same thing.
 *
 * Quiz answers live in ./answer-keys.ts, a server-only module the client
 * bundle never sees. Live grading happens in Postgres against quiz_keys,
 * which no client role can read.
 *
 * Paths form prerequisite chains: Climate Foundations opens Energy and Green
 * Finance; Energy opens Grid Futures; Waste & Circularity opens Circular
 * Cities; Food Systems opens Regenerative Food. Five questions per quiz, so
 * a pass (≥ 70%) needs four right and the +25% bonus needs all five. What
 * each course unlocks (titles, frames, advanced tasks) is in ./unlocks.ts.
 */
import type { CourseCoverSpec, TaskCategory } from "@/lib/data/types";

export type CourseLevel = "beginner" | "intermediate" | "advanced" | "expert";

/** Interactive figures rendered inside lessons (components/learn/figures). */
export type LessonFigure =
  | { kind: "emissions-split" }
  | { kind: "cumulative-co2" }
  | { kind: "grid-balance" }
  | { kind: "cost-curve" }
  | { kind: "heat-pump" }
  | { kind: "shower-calculator" }
  | { kind: "waste-ladder" }
  | { kind: "food-footprint" }
  | { kind: "pollinator-plate" }
  | { kind: "big-three" }
  | { kind: "cap-and-trade" }
  | { kind: "compound-growth" };

export interface LessonCheck {
  q: string;
  options: string[];
  answer: number;
  why: string;
}

export interface Lesson {
  index: number; // 1-based, matches lessons.order_index
  title: string;
  /** Lightweight markdown: paragraphs, **bold**, *italic*, "- " bullet lists. */
  body: string;
  minutes: number;
  figure?: LessonFigure;
  /** Inline knowledge check (not graded for Spark). */
  check?: LessonCheck;
}

export interface QuizQuestion {
  q: string;
  options: string[];
}

export interface Course {
  slug: string;
  path: string;
  title: string;
  summary: string;
  cover: CourseCoverSpec;
  category: TaskCategory;
  level: CourseLevel;
  minutes: number;
  reward: number;
  prerequisites: string[]; // course slugs
  lessons: Lesson[];
  quiz: { questions: QuizQuestion[]; passPct: number };
}

export const COURSES: Course[] = [
  {
    slug: "climate-foundations",
    path: "Climate Foundations",
    title: "Climate, Clearly",
    summary: "What the greenhouse effect is, where emissions come from, and which levers matter most, in plain language.",
    cover: { motif: "orbits", hue: 152 },
    category: "learning",
    level: "beginner",
    minutes: 25,
    reward: 150,
    prerequisites: [],
    lessons: [
      {
        index: 1,
        title: "The blanket around the planet",
        body: "Greenhouse gases let sunlight in and slow heat on its way back out. Without them Earth would average about −18 °C; with them it's a liveable 15 °C.\n\nSince 1850, carbon dioxide has risen from about 280 to over 420 parts per million, and the planet has warmed by roughly 1.2 °C.\n\n**Key idea:** warming tracks *cumulative* emissions. Every tonne adds to a running total that stays in the air for centuries, wherever it comes from.",
        minutes: 8,
        figure: { kind: "cumulative-co2" },
        check: {
          q: "If yearly emissions stopped rising but stayed level, would warming stop?",
          options: ["Yes, straight away", "No, the running total keeps growing, so warming continues"],
          answer: 1,
          why: "Warming follows the cumulative total of CO₂, so level emissions still add to it every year. Only reaching net zero stops the total climbing.",
        },
      },
      {
        index: 2,
        title: "Where emissions come from",
        body: "Globally, electricity and heat make up about 34% of emissions, industry 24%, agriculture and land use 22%, transport 15% and buildings 6%.\n\nYour own footprint is shaped most by **how you move, what you eat, and how your home is heated**. Those three usually make up three-quarters of a personal footprint.",
        minutes: 8,
        figure: { kind: "emissions-split" },
        check: {
          q: "Which sector emits the most worldwide?",
          options: ["Aviation", "Electricity and heat", "Shipping"],
          answer: 1,
          why: "Power and heat generation is the largest single source, which is why cleaning up the grid matters so much.",
        },
      },
      {
        index: 3,
        title: "Levers that matter",
        body: "Big levers:\n- electrify heat and transport\n- eat more plants\n- waste less food\n- fly less\n\nSmall but real: LEDs, cold washes, line-drying.\n\nAction beats anxiety, and habits compound. A swap you make every week is worth far more than a grand gesture you make once.",
        minutes: 9,
      },
    ],
    quiz: {
      passPct: 70,
      questions: [
        { q: "Warming tracks…", options: ["Annual emissions only", "Cumulative emissions", "Population"] },
        { q: "Which sector emits the most worldwide?", options: ["Electricity and heat", "Aviation", "Shipping"] },
        { q: "Which of these is a big lever?", options: ["Unplugging chargers", "Electrifying heat and transport", "Paper straws"] },
        { q: "Roughly how much has the planet warmed since 1850?", options: ["About 0.2 °C", "About 1.2 °C", "About 4 °C"] },
        { q: "Which three areas shape most personal footprints?", options: ["Travel, food and home heating", "Phones, laundry and lighting", "Packaging, paper and plastic"] },
      ],
    },
  },
  {
    slug: "energy-switch",
    path: "Energy",
    title: "The Energy Switch",
    summary: "How the grid works, why renewables got cheap, and the home changes with the biggest payoff.",
    cover: { motif: "waves", hue: 42 },
    category: "energy",
    level: "intermediate",
    minutes: 35,
    reward: 300,
    prerequisites: ["climate-foundations"],
    lessons: [
      {
        index: 1,
        title: "How the grid balances",
        body: "Supply must match demand every second. Batteries, hydro and flexible demand fill the gaps when wind and sun dip.\n\nThat's why running the dishwasher at midday on a sunny day is a real, if small, help: it moves demand to when clean power is plentiful.",
        minutes: 12,
        figure: { kind: "grid-balance" },
        check: {
          q: "What happens if supply and demand drift apart for a few seconds?",
          options: ["Nothing, the grid stores the difference", "The frequency shifts, and reserves must respond"],
          answer: 1,
          why: "A grid holds very little stored energy, so operators keep reserves ready to correct within seconds.",
        },
      },
      {
        index: 2,
        title: "Why renewables won",
        body: "Solar module prices fell about 90% in a decade. New solar and onshore wind are now the cheapest electricity in most of the world.\n\nThe cost curve kept falling because every doubling of installed capacity cut prices by roughly a fifth. That's a learning rate, and it's why early adopters made it cheaper for everyone.",
        minutes: 11,
        figure: { kind: "cost-curve" },
      },
      {
        index: 3,
        title: "Your home, electrified",
        body: "Heat pumps move heat instead of making it, so they're typically **about 3× more efficient** than a gas boiler.\n\nInduction hobs, heat-pump dryers and smart thermostats follow the same idea: move or control heat rather than burn fuel for it.",
        minutes: 12,
        figure: { kind: "heat-pump" },
        check: {
          q: "Why can a heat pump deliver more heat than the electricity it uses?",
          options: ["It burns the electricity hotter", "It moves existing heat from outside instead of making it"],
          answer: 1,
          why: "Moving heat takes far less energy than generating it, which is where the 3× comes from.",
        },
      },
    ],
    quiz: {
      passPct: 70,
      questions: [
        { q: "Grid supply and demand must match…", options: ["Daily", "Every second", "Monthly"] },
        { q: "In a decade, solar module prices fell by about…", options: ["10%", "50%", "90%"] },
        { q: "How efficient is a heat pump compared with a gas boiler?", options: ["About the same", "About 3×", "About half"] },
        { q: "What fills the gap when wind and sun dip?", options: ["Batteries, hydro and flexible demand", "Nothing, the lights go out", "Turning off every solar panel"] },
        { q: "Why did renewable costs keep falling?", options: ["Each doubling of capacity cut prices by about a fifth", "Governments fixed the price", "Sunlight became stronger"] },
      ],
    },
  },
  {
    slug: "water-wise",
    path: "Water",
    title: "Water Wise",
    summary: "Where your water comes from, what it costs to treat and heat, and how to use far less without noticing.",
    cover: { motif: "ripples", hue: 195 },
    category: "water",
    level: "beginner",
    minutes: 20,
    reward: 150,
    prerequisites: [],
    lessons: [
      {
        index: 1,
        title: "The hidden energy in water",
        body: "Treating, pumping and heating water uses energy. Hot water is often a home's **second-biggest energy use**, after space heating.\n\nA ten-minute shower can use as much energy as running a fridge for two days.",
        minutes: 10,
        figure: { kind: "shower-calculator" },
      },
      {
        index: 2,
        title: "Easy wins",
        body: "Shorter showers, full loads, fixed leaks. A dripping tap can waste **5,000 litres a year**.\n\nCold washes are the quiet hero: most of a washing machine's energy goes into heating the water.",
        minutes: 10,
        check: {
          q: "Where does most of a washing machine's energy go?",
          options: ["Spinning the drum", "Heating the water"],
          answer: 1,
          why: "Heating water dominates. Washing at 30 °C instead of 60 °C cuts a cycle's energy by more than half.",
        },
      },
    ],
    quiz: {
      passPct: 70,
      questions: [
        { q: "Hot water is often a home's…", options: ["Smallest energy use", "Second-biggest energy use", "Zero energy use"] },
        { q: "How much can a dripping tap waste in a year?", options: ["50 litres", "5,000 litres", "5 litres"] },
        { q: "Which is the best easy win?", options: ["Shorter showers", "Bottled water", "Hotter washes"] },
        { q: "Where does most of a washing machine's energy go?", options: ["The display", "Spinning the drum", "Heating the water"] },
        { q: "Why does saving water also save energy?", options: ["Water is treated, pumped and often heated", "It doesn't", "Taps run on electricity"] },
      ],
    },
  },
  {
    slug: "waste-circularity",
    path: "Waste & Circularity",
    title: "Loop, Don't Toss",
    summary: "Reduce, reuse, repair, recycle, in that order, and why the order matters.",
    cover: { motif: "loops", hue: 95 },
    category: "waste",
    level: "beginner",
    minutes: 25,
    reward: 150,
    prerequisites: [],
    lessons: [
      {
        index: 1,
        title: "The waste hierarchy",
        body: "Reduce first, then reuse, repair and recycle, with landfill last. Recycling is the **fourth-best** option, not the first.\n\nEach step down the ladder keeps less of the energy and material that went into making the thing.",
        minutes: 12,
        figure: { kind: "waste-ladder" },
        check: {
          q: "You have a working jacket you no longer wear. What's the best option?",
          options: ["Recycle the fabric", "Give it to someone who'll wear it"],
          answer: 1,
          why: "Reuse keeps the whole jacket, and all the energy that made it, in use. Recycling breaks it down and loses most of that.",
        },
      },
      {
        index: 2,
        title: "Repair culture",
        body: "Extending a phone's life by one year saves more than recycling it ever could. About 80% of its lifetime footprint comes from making it.\n\nRepair cafés, spare parts and a small screwdriver set go a long way.",
        minutes: 13,
      },
    ],
    quiz: {
      passPct: 70,
      questions: [
        { q: "What's at the top of the waste hierarchy?", options: ["Recycle", "Reduce", "Landfill"] },
        { q: "Where does recycling rank?", options: ["First", "Fourth", "Last"] },
        { q: "What's best for a working phone?", options: ["Recycle it", "Keep using it longer", "Bin it"] },
        { q: "Most of a phone's lifetime footprint comes from…", options: ["Making it", "Charging it", "Shipping it to you"] },
        { q: "Which comes straight after reduce?", options: ["Landfill", "Incinerate", "Reuse"] },
      ],
    },
  },
  {
    slug: "food-systems",
    path: "Food Systems",
    title: "What's On Your Plate",
    summary: "The surprising truth about food miles, protein footprints and waste.",
    cover: { motif: "seeds", hue: 28 },
    category: "food",
    level: "intermediate",
    minutes: 30,
    reward: 300,
    prerequisites: [],
    lessons: [
      {
        index: 1,
        title: "What matters most",
        body: "What you eat matters far more than how far it travelled. Transport is usually **under 10%** of a food's footprint.\n\nA kilo of beef can be responsible for more than 60 kg of CO₂e; a kilo of lentils, under 1 kg.",
        minutes: 15,
        figure: { kind: "food-footprint" },
        check: {
          q: "Local beef or imported lentils: which usually has the lower footprint?",
          options: ["Local beef", "Imported lentils"],
          answer: 1,
          why: "Production dwarfs transport. Even shipped across the world, lentils come out far ahead.",
        },
      },
      {
        index: 2,
        title: "Waste less, eat well",
        body: "About a third of food is wasted. Planning, storing well and loving leftovers are climate action.\n\nWasted food also wastes the water, land and energy that grew it.",
        minutes: 15,
      },
    ],
    quiz: {
      passPct: 70,
      questions: [
        { q: "Food transport is usually what share of the footprint?", options: ["Under 10%", "About 50%", "Over 80%"] },
        { q: "About how much food is wasted?", options: ["About a third", "About 1%", "About 90%"] },
        { q: "Which protein usually has the lowest footprint?", options: ["Beef", "Lentils", "Lamb"] },
        { q: "What matters most for a food's footprint?", options: ["What it is and how it was produced", "How far it travelled", "Its packaging colour"] },
        { q: "Wasted food also wastes…", options: ["Nothing else", "The water, land and energy that grew it", "Only the money you spent"] },
      ],
    },
  },
  {
    slug: "biodiversity-now",
    path: "Biodiversity",
    title: "Biodiversity Now",
    summary: "Why species loss matters as much as carbon, and what a single garden or balcony can do.",
    cover: { motif: "leaves", hue: 130 },
    category: "nature",
    level: "intermediate",
    minutes: 30,
    reward: 300,
    prerequisites: [],
    lessons: [
      {
        index: 1,
        title: "Why species matter",
        body: "Pollinators, soil life and predators hold ecosystems, and our food, together. About three-quarters of leading food crops rely at least partly on pollinators.",
        minutes: 15,
        figure: { kind: "pollinator-plate" },
      },
      {
        index: 2,
        title: "A garden as habitat",
        body: "Native plants, water and messy corners turn a small space into a refuge. A balcony with three native flowering plants can feed bees all season.\n\nLeave the leaves: fallen leaves shelter the insects birds feed their young.",
        minutes: 15,
        check: {
          q: "Which helps wildlife most in a small garden?",
          options: ["A neat lawn and paving", "Native plants, water and a wild corner"],
          answer: 1,
          why: "Native plants feed local insects, water draws everything in, and wild corners give shelter.",
        },
      },
    ],
    quiz: {
      passPct: 70,
      questions: [
        { q: "Pollinators matter because…", options: ["They look nice", "Much of our food depends on them", "They only eat pests"] },
        { q: "What makes the best garden habitat?", options: ["A paved yard", "Native plants, water and wild corners", "Plastic grass"] },
        { q: "How does biodiversity loss compare with carbon?", options: ["It doesn't matter", "It matters less", "It matters as much"] },
        { q: "Why leave fallen leaves in a corner?", options: ["They shelter insects that birds feed their young", "They keep cats away", "They have no use"] },
        { q: "What share of leading food crops rely partly on pollinators?", options: ["About 5%", "About three-quarters", "All of them"] },
      ],
    },
  },
  {
    slug: "sustainable-living",
    path: "Sustainable Living",
    title: "Live Lighter",
    summary: "A practical tour of the everyday choices that add up, and the ones that don't.",
    cover: { motif: "grid", hue: 170 },
    category: "community",
    level: "beginner",
    minutes: 20,
    reward: 150,
    prerequisites: [],
    lessons: [
      {
        index: 1,
        title: "The big three",
        body: "Transport, home energy and food make up most personal footprints. Start there, and the rest follows.",
        minutes: 10,
        figure: { kind: "big-three" },
      },
      {
        index: 2,
        title: "Beware the small stuff",
        body: "Plastic straws matter for oceans, not much for carbon. Know which battle you're fighting, and pick the swap that fits the goal.",
        minutes: 10,
        check: {
          q: "You want to cut your carbon footprint fastest. Which swap first?",
          options: ["Switch to a bamboo toothbrush", "Swap your weekly car commute for the train"],
          answer: 1,
          why: "Transport is one of the big three; a toothbrush is a rounding error for carbon, though it still helps cut plastic.",
        },
      },
    ],
    quiz: {
      passPct: 70,
      questions: [
        { q: "What are the big three footprints?", options: ["Transport, home energy and food", "Straws, bags and cups", "Phones, books and pens"] },
        { q: "Plastic straws matter most for…", options: ["Carbon", "Oceans", "Air quality"] },
        { q: "Where should you start?", options: ["The big three", "The smallest item", "Nowhere"] },
        { q: "Which swap cuts carbon the most?", options: ["A bamboo toothbrush", "A train instead of a weekly car commute", "Paper bags"] },
        { q: "Why focus on habits you repeat?", options: ["They compound week after week", "They're more fun", "They cost nothing"] },
      ],
    },
  },
  {
    slug: "green-finance",
    path: "Green Finance",
    title: "Money That Grows Things",
    summary: "Carbon markets, green bonds and how capital shapes the transition.",
    cover: { motif: "bars", hue: 265 },
    category: "learning",
    level: "advanced",
    minutes: 45,
    reward: 450,
    prerequisites: ["climate-foundations"],
    lessons: [
      {
        index: 1,
        title: "Carbon markets",
        body: "Cap-and-trade sets a ceiling on total emissions and lets the price find the cheapest cuts. Firms that can cut cheaply sell permits to those that can't.\n\nThe cap tightens each year, so the total falls no matter who does the cutting.",
        minutes: 15,
        figure: { kind: "cap-and-trade" },
        check: {
          q: "In cap-and-trade, what guarantees emissions fall?",
          options: ["The permit price", "The cap tightening over time"],
          answer: 1,
          why: "The price decides who cuts; the shrinking cap decides how much is cut in total.",
        },
      },
      {
        index: 2,
        title: "Green bonds",
        body: "Green bonds are debt earmarked for climate projects. Look for third-party verification and clear reporting on what the money actually built, and be wary of vague goals with no numbers.",
        minutes: 15,
      },
      {
        index: 3,
        title: "Your money's footprint",
        body: "Pensions and savings are invested somewhere. Where matters: moving a pension to a low-carbon fund can outweigh years of personal swaps.\n\nCompounding works for impact too. Money invested early in clean infrastructure keeps working for decades.",
        minutes: 15,
        figure: { kind: "compound-growth" },
      },
    ],
    quiz: {
      passPct: 70,
      questions: [
        { q: "Cap-and-trade sets…", options: ["A price floor only", "A ceiling, and lets the price find the cheapest cuts", "No limit"] },
        { q: "Green bonds are…", options: ["Shares", "Debt earmarked for climate projects", "Grants"] },
        { q: "Your pension is…", options: ["Always green", "Not invested", "Invested somewhere, and where matters"] },
        { q: "What should you look for in a green bond?", options: ["Third-party verification and clear reporting", "A leafy logo", "The highest interest rate"] },
        { q: "In cap-and-trade, emissions fall because…", options: ["The cap tightens over time", "Permits are free", "Prices always rise"] },
      ],
    },
  },
  {
    slug: "grid-futures",
    path: "Energy",
    title: "Grid Futures",
    summary: "Storage, demand response and the 24/7 clean grid: how a power system runs on weather.",
    cover: { motif: "waves", hue: 58 },
    category: "energy",
    level: "advanced",
    minutes: 40,
    reward: 450,
    prerequisites: ["energy-switch"],
    lessons: [
      {
        index: 1,
        title: "Storage at every timescale",
        body: "Batteries cover minutes to hours, pumped hydro covers hours to days, and long-duration storage such as hydrogen or thermal stores covers seasons.\n\nThe clean grid isn't one technology; it's a portfolio matched to timescales.",
        minutes: 13,
        check: {
          q: "Which storage suits covering a calm, dark week in winter?",
          options: ["Phone-sized batteries", "Long-duration storage and interconnection"],
          answer: 1,
          why: "Short batteries shine for hours; seasonal gaps need long-duration storage and links to other regions.",
        },
      },
      {
        index: 2,
        title: "Demand that listens",
        body: "Smart chargers, heat pumps with thermal mass and flexible industry can shift demand to match supply. Moving demand by a few hours is often cheaper than building new supply.",
        minutes: 13,
        figure: { kind: "grid-balance" },
      },
      {
        index: 3,
        title: "Counting clean hours",
        body: "Annual renewable matching can hide fossil power at night. Hourly, 24/7 matching tracks whether every hour is clean, and rewards storage and flexibility honestly.",
        minutes: 14,
      },
    ],
    quiz: {
      passPct: 70,
      questions: [
        { q: "Which storage covers minutes to hours best?", options: ["Seasonal hydrogen", "Batteries", "Coal stockpiles"] },
        { q: "Demand response means…", options: ["Building more coal plants", "Exporting all power abroad", "Shifting use to when supply is plentiful"] },
        { q: "Why can annual renewable matching mislead?", options: ["It hides fossil power in hours with no clean supply", "It counts too much solar", "It ignores wind"] },
        { q: "What does 24/7 matching reward?", options: ["Night-time coal", "Storage and flexibility", "Higher bills"] },
        { q: "A clean grid is best described as…", options: ["One perfect technology", "A portfolio matched to timescales", "Solar panels only"] },
      ],
    },
  },
  {
    slug: "circular-cities",
    path: "Waste & Circularity",
    title: "Circular Cities",
    summary: "How cities design waste out: deposit schemes, repair networks, material banks and sharing.",
    cover: { motif: "loops", hue: 110 },
    category: "waste",
    level: "advanced",
    minutes: 40,
    reward: 450,
    prerequisites: ["waste-circularity"],
    lessons: [
      {
        index: 1,
        title: "Designing waste out",
        body: "Most of a product's environmental impact is locked in at the design stage. Modular parts, standard screws and recyclable single materials make every later step possible.",
        minutes: 13,
      },
      {
        index: 2,
        title: "Deposits and take-back",
        body: "Deposit-return schemes routinely reach collection rates above 90% for bottles and cans, because a small refund turns waste into value.\n\nTake-back programmes do the same for electronics and textiles.",
        minutes: 13,
        check: {
          q: "Why do deposit-return schemes collect so much?",
          options: ["Fines for littering", "A small refund turns waste into value"],
          answer: 1,
          why: "A refund gives every bottle a price, so people, shops and collectors all have a reason to bring it back.",
        },
      },
      {
        index: 3,
        title: "The sharing city",
        body: "Tool libraries, repair cafés and shared mobility mean fewer things sit idle. A drill is used for about 13 minutes in its whole life; sharing it serves a street.",
        minutes: 14,
      },
    ],
    quiz: {
      passPct: 70,
      questions: [
        { q: "Where is most of a product's impact locked in?", options: ["At disposal", "At design", "In the shop"] },
        { q: "Deposit-return schemes often collect…", options: ["Under 20%", "Exactly half", "Over 90%"] },
        { q: "Which design choice helps repair?", options: ["Glued-shut cases", "Modular parts and standard screws", "Mixed fused materials"] },
        { q: "A tool library works because…", options: ["Most tools sit idle almost all the time", "Tools are expensive to recycle", "It replaces shops"] },
        { q: "Take-back programmes do what?", options: ["Charge extra fees", "Return products to makers for reuse or recycling", "Ban products"] },
      ],
    },
  },
  {
    slug: "regenerative-food",
    path: "Food Systems",
    title: "Regenerative Food",
    summary: "Soil carbon, agroforestry and the farms that give back more than they take.",
    cover: { motif: "seeds", hue: 18 },
    category: "food",
    level: "expert",
    minutes: 50,
    reward: 600,
    prerequisites: ["food-systems"],
    lessons: [
      {
        index: 1,
        title: "Living soil",
        body: "Healthy soil holds water, feeds crops and stores carbon. Cover crops, less tillage and diverse rotations keep it covered, alive and rooted year-round.",
        minutes: 16,
        check: {
          q: "What does a cover crop do between harvests?",
          options: ["Nothing useful", "Protects soil, feeds soil life and can store carbon"],
          answer: 1,
          why: "Bare soil erodes and loses carbon; living roots hold it together and feed the microbes that build it.",
        },
      },
      {
        index: 2,
        title: "Trees on farms",
        body: "Agroforestry mixes trees with crops or grazing. The trees shade animals, break wind, hold soil and store carbon, while still producing fruit, nuts or timber.",
        minutes: 17,
      },
      {
        index: 3,
        title: "Measuring what matters",
        body: "Soil carbon is real but hard to measure and can be lost again. Good schemes sample soil over years, pay for practices and outcomes, and stay honest about permanence.",
        minutes: 17,
      },
    ],
    quiz: {
      passPct: 70,
      questions: [
        { q: "Which practice keeps soil covered between harvests?", options: ["Deep ploughing", "Cover crops", "Burning stubble"] },
        { q: "Agroforestry means…", options: ["Clearing forest for farms", "Indoor farming", "Mixing trees with crops or grazing"] },
        { q: "Why is soil carbon tricky to credit?", options: ["It's hard to measure and can be lost again", "It's invisible to science", "It never changes"] },
        { q: "Less tillage helps soil by…", options: ["Making it drier", "Keeping its structure and life intact", "Removing roots"] },
        { q: "Good soil-carbon schemes…", options: ["Pay once and never check", "Count every field as carbon-negative", "Sample over years and stay honest about permanence"] },
      ],
    },
  },
];

export const COURSE_BY_SLUG = new Map(COURSES.map((c) => [c.slug, c]));

export function getCourse(slug: string): Course | undefined {
  return COURSE_BY_SLUG.get(slug);
}

/** The paths in catalogue order, each with its courses in order. */
export function coursesByPath(): { path: string; courses: Course[] }[] {
  const out = new Map<string, Course[]>();
  for (const c of COURSES) out.set(c.path, [...(out.get(c.path) ?? []), c]);
  return [...out].map(([path, courses]) => ({ path, courses }));
}

/** Courses that list `slug` as a prerequisite. */
export function coursesUnlockedBy(slug: string): Course[] {
  return COURSES.filter((c) => c.prerequisites.includes(slug));
}
