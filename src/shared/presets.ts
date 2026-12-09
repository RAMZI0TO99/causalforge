import type { CausalModel, Critique } from "../engine/schema.ts";

export interface PresetScenario {
  id: string;
  chipLabel: string;
  prompt: string;
  model: CausalModel;
  critiques: Critique[];
}

export const PRESET_SCENARIOS: PresetScenario[] = [
  {
    id: "viral-free-api",
    chipLabel: "Viral app on free API",
    prompt:
      "A student launches a viral AI web app on a free API tier with strict daily rate limits. Word of mouth brings more users, but hitting 429 rate limits damages reputation and drives churn unless caching and fallback quality keep the experience smooth.",
    model: {
      id: "viral-free-api",
      title: "Viral App on a Free API Tier",
      summary:
        "Models how organic word-of-mouth growth collides with free-tier rate limits, causing reputational blowback unless response caching and graceful fallbacks absorb demand.",
      domain: "Software Systems",
      time_unit: "days",
      horizon: 30,
      dt: 0.25,
      primary_stock_id: "active_users",
      stocks: [
        {
          id: "active_users",
          label: "Active Users",
          unit: "users",
          initial: 80,
          min: 0,
          max: 3000,
          equation: "organic_inflow - churn_outflow",
          description: "Daily active users interacting with the live demo.",
        },
        {
          id: "reputation",
          label: "Product Reputation",
          unit: "score",
          initial: 72,
          min: 0,
          max: 100,
          equation:
            "0.22 * (1 - overload_ratio) * (100 - reputation) - 18 * overload_ratio * (1 - fallback_quality) * (reputation / 100)",
          description: "Perceived reliability (0-100) shaped by uptime and fallback UX.",
        },
        {
          id: "api_headroom",
          label: "API Quota Headroom",
          unit: "%",
          initial: 92,
          min: 0,
          max: 100,
          equation: "0.9 * (100 - api_headroom) - 0.85 * quota_load * 100",
          description: "Remaining rolling free-tier API capacity before 429 errors trigger.",
        },
      ],
      parameters: [
        {
          id: "viral_share_rate",
          label: "Viral Share Rate",
          unit: "1/day",
          value: 0.26,
          min: 0.05,
          max: 0.55,
          step: 0.01,
          uncertainty_pct: 0.14,
          description: "Daily organic referrals generated per satisfied user.",
        },
        {
          id: "cache_hit_ratio",
          label: "Cache & Preset Hit Ratio",
          unit: "share",
          value: 0.35,
          min: 0.0,
          max: 0.92,
          step: 0.02,
          uncertainty_pct: 0.1,
          description: "Fraction of user requests served from cache or presets without hitting the LLM API.",
        },
        {
          id: "daily_free_cap",
          label: "Free Tier Capacity",
          unit: "req/day",
          value: 450,
          min: 100,
          max: 1500,
          step: 25,
          uncertainty_pct: 0.08,
          description: "Total uncached live requests the free API quota handles per day.",
        },
        {
          id: "fallback_quality",
          label: "Fallback UX Quality",
          unit: "0-1",
          value: 0.4,
          min: 0.0,
          max: 0.95,
          step: 0.05,
          uncertainty_pct: 0.12,
          description: "How well degraded/offline mode preserves trust when rate limits hit.",
        },
      ],
      auxiliaries: [
        {
          id: "uncached_requests",
          label: "Uncached API Demand",
          unit: "req/day",
          equation: "active_users * 1.4 * (1 - cache_hit_ratio)",
          description: "Live API calls hitting upstream providers each day.",
        },
        {
          id: "quota_load",
          label: "Quota Load Ratio",
          unit: "ratio",
          equation: "clamp(uncached_requests / daily_free_cap, 0, 2.5)",
          description: "Demand divided by daily free-tier cap (>1 means 429 throttling).",
        },
        {
          id: "overload_ratio",
          label: "429 Error Exposure",
          unit: "0-1",
          equation: "0.5 * (1 + tanh(3.2 * (quota_load - 0.95)))",
          description: "Smooth fraction of requests experiencing rate-limit errors.",
        },
        {
          id: "organic_inflow",
          label: "New User Signups",
          unit: "users/day",
          equation:
            "active_users * viral_share_rate * (reputation / 100) * (1 - active_users / 3000) + 12 * (reputation / 100)",
          description: "New users arriving via sharing and demos, capped by market size.",
        },
        {
          id: "churn_outflow",
          label: "Daily User Churn",
          unit: "users/day",
          equation:
            "active_users * (0.04 + 0.24 * overload_ratio * (1 - 0.65 * fallback_quality))",
          description: "Users leaving due to normal attrition plus 429 frustration.",
        },
      ],
      feedback_loops: [
        {
          id: "R1",
          name: "Word-of-Mouth Viral Surge",
          type: "reinforcing",
          nodes: ["active_users", "organic_inflow"],
          explanation: "More active users share the app, pulling in additional users while reputation remains high.",
        },
        {
          id: "B1",
          name: "429 Quota Collapse Loop",
          type: "balancing",
          nodes: ["active_users", "uncached_requests", "overload_ratio", "reputation", "churn_outflow"],
          explanation: "Higher traffic exhausts the free tier, triggering 429 errors that erode reputation and accelerate churn.",
        },
      ],
      edge_rationales: [
        { source: "active_users", target: "uncached_requests", rationale: "Each active user issues ~1.4 uncached requests/day." },
        { source: "cache_hit_ratio", target: "uncached_requests", rationale: "Higher cache hits shield the upstream API from traffic spikes." },
        { source: "overload_ratio", target: "reputation", rationale: "Exposed 429 failures rapidly erode perceived reliability." },
        { source: "reputation", target: "organic_inflow", rationale: "Users only share demos they trust to work." },
      ],
      assumptions: [
        "Average user sends 1.4 interactive synthesis requests per day.",
        "Total addressable launch audience caps at 3,000 active users over 30 days.",
        "Fallback UX softens reputational loss but does not eliminate churn under sustained 429s.",
      ],
      known_limitations: [
        "Uses continuous daily averages rather than minute-by-minute burst TPM queues.",
        "Does not model multi-provider failover tiers separately.",
      ],
    },
    critiques: [
      {
        id: "crit-traffic-spike",
        severity: "high",
        category: "boundary_failure",
        title: "Missing sudden Hacker News / judging-day traffic burst",
        explanation:
          "Organic growth is modeled as smooth logistic adoption, but real demos experience sudden step-function spikes when judges or social feeds link the URL simultaneously.",
        failure_scenario:
          "A sudden 400-user spike around day 10 overwhelms uncached free tiers overnight, crashing reputation before steady-state caching catches up.",
        patch_summary: "Add an external launch-spike burst parameter peaking around day 10.",
        patch: {
          add_parameters: [
            {
              id: "launch_spike_users",
              label: "Launch Spike Burst",
              unit: "users/day",
              value: 140,
              min: 0,
              max: 400,
              step: 10,
              uncertainty_pct: 0.2,
              description: "Sudden external referral wave peaking near day 10.",
            },
          ],
          add_auxiliaries: [
            {
              id: "spike_wave",
              label: "External Spike Wave",
              unit: "users/day",
              equation: "launch_spike_users * exp(-0.18 * (t - 10)^2)",
              description: "Short Gaussian traffic surge around day 10.",
            },
          ],
          update_equations: {
            organic_inflow:
              "active_users * viral_share_rate * (reputation / 100) * (1 - active_users / 3000) + 12 * (reputation / 100) + spike_wave",
          },
          update_bounds: {},
          add_feedback_loops: [],
        },
      },
      {
        id: "crit-reputation-scar",
        severity: "medium",
        category: "delay_or_unit_gap",
        title: "Reputation recovers too quickly after an outage",
        explanation:
          "The current recovery term (0.22 * (100 - reputation)) bounces reputation back within days of a 429 collapse, ignoring sticky negative reviews.",
        failure_scenario:
          "After a severe outage drops reputation below 40, real users rarely return immediately once quota resets.",
        patch_summary: "Add a reputation recovery friction lever that slows post-outage trust repair.",
        patch: {
          add_parameters: [
            {
              id: "trust_recovery_speed",
              label: "Trust Recovery Speed",
              unit: "1/day",
              value: 0.08,
              min: 0.02,
              max: 0.25,
              step: 0.01,
              uncertainty_pct: 0.15,
              description: "How fast damaged reputation repairs when uptime returns.",
            },
          ],
          add_auxiliaries: [],
          update_equations: {
            reputation:
              "trust_recovery_speed * (1 - overload_ratio) * (100 - reputation) * (reputation / 100) - 20 * overload_ratio * (1 - fallback_quality) * (reputation / 100)",
          },
          update_bounds: {},
          add_feedback_loops: [
            {
              id: "R2",
              name: "Sticky Reputation Scar",
              type: "reinforcing",
              nodes: ["reputation", "organic_inflow", "active_users"],
              explanation: "Low reputation weakens both word-of-mouth inflow and trust recovery speed.",
            },
          ],
        },
      },
    ],
  },
  {
    id: "coffee-shop-pricing",
    chipLabel: "Coffee shop price hike",
    prompt:
      "An independent campus coffee shop wants to raise latte prices to protect cash reserves just as a new chain opens across the street offering promotional discounts. Higher prices boost margin per cup but risk eroding loyalty and daily foot traffic.",
    model: {
      id: "coffee-shop-pricing",
      title: "Campus Coffee Shop vs. New Competitor",
      summary:
        "Explores the tension between per-cup margin expansion and delayed customer defection when raising prices opposite a discounted rival.",
      domain: "Microeconomics",
      time_unit: "weeks",
      horizon: 26,
      dt: 0.25,
      primary_stock_id: "cash_reserve",
      stocks: [
        {
          id: "daily_customers",
          label: "Daily Customers",
          unit: "people/day",
          initial: 220,
          min: 0,
          max: 500,
          equation: "acquisition_rate - defection_rate",
          description: "Average customers served per day.",
        },
        {
          id: "brand_loyalty",
          label: "Customer Loyalty",
          unit: "index",
          initial: 68,
          min: 0,
          max: 100,
          equation:
            "0.25 * (quality_index * 100 - brand_loyalty) - 4.5 * price_shock * (brand_loyalty / 100)",
          description: "Habitual preference shielding the shop from competitor discounts (0-100).",
        },
        {
          id: "cash_reserve",
          label: "Cash Reserve",
          unit: "USD",
          initial: 12000,
          min: 0,
          max: 60000,
          equation: "weekly_net_profit",
          description: "Operating cash cushion after ingredients, rent, and perks.",
        },
      ],
      parameters: [
        {
          id: "cup_price",
          label: "Average Cup Price",
          unit: "USD",
          value: 5.75,
          min: 3.75,
          max: 7.5,
          step: 0.25,
          uncertainty_pct: 0.05,
          description: "Menu price per specialty drink.",
        },
        {
          id: "quality_index",
          label: "Bean & Service Quality",
          unit: "0-1",
          value: 0.78,
          min: 0.4,
          max: 0.98,
          step: 0.02,
          uncertainty_pct: 0.08,
          description: "Product & barista quality relative to the rival chain.",
        },
        {
          id: "competitor_price",
          label: "Rival Promo Price",
          unit: "USD",
          value: 4.5,
          min: 3.25,
          max: 6.25,
          step: 0.25,
          uncertainty_pct: 0.14,
          description: "Competitor's effective promotional drink price.",
        },
        {
          id: "weekly_fixed_cost",
          label: "Weekly Fixed Overhead",
          unit: "USD/wk",
          value: 3400,
          min: 2200,
          max: 5200,
          step: 100,
          uncertainty_pct: 0.1,
          description: "Rent, utilities, and baseline staffing costs per week.",
        },
      ],
      auxiliaries: [
        {
          id: "price_shock",
          label: "Price Premium Gap",
          unit: "USD",
          equation: "max(0, cup_price - competitor_price)",
          description: "How much more expensive the shop is than the competitor.",
        },
        {
          id: "acquisition_rate",
          label: "Weekly Customer Gain",
          unit: "cust/wk",
          equation:
            "0.14 * (500 - daily_customers) * (brand_loyalty / 100) * (1 / (1 + 0.45 * price_shock))",
          description: "New/returning customers attracted by quality and word of mouth.",
        },
        {
          id: "defection_rate",
          label: "Weekly Defection",
          unit: "cust/wk",
          equation:
            "daily_customers * (0.05 + 0.11 * price_shock * (1 - 0.6 * brand_loyalty / 100))",
          description: "Customers switching to the cheaper rival each week.",
        },
        {
          id: "weekly_net_profit",
          label: "Weekly Net Profit",
          unit: "USD/wk",
          equation:
            "daily_customers * 7 * (cup_price - (1.25 + 1.4 * quality_index)) - weekly_fixed_cost",
          description: "Gross drink margin times 7 days minus fixed overhead.",
        },
      ],
      feedback_loops: [
        {
          id: "B1",
          name: "Price-Elasticity Erosion",
          type: "balancing",
          nodes: ["brand_loyalty", "defection_rate", "daily_customers"],
          explanation: "Widening the price gap erodes loyalty, which compounds customer defection.",
        },
        {
          id: "R1",
          name: "Loyalty Retention Flywheel",
          type: "reinforcing",
          nodes: ["brand_loyalty", "acquisition_rate", "daily_customers"],
          explanation: "High quality builds loyalty that keeps foot traffic resilient even at higher prices.",
        },
      ],
      edge_rationales: [
        { source: "price_shock", target: "brand_loyalty", rationale: "Steep price premiums erode customer goodwill over weeks." },
        { source: "daily_customers", target: "weekly_net_profit", rationale: "Unit volume multiplies per-cup contribution margin." },
      ],
      assumptions: [
        "Shop operates 7 days per week with stable campus foot traffic pool of 500 potential regulars.",
        "Ingredient/barista variable cost scales linearly with quality_index ($1.25 + $1.40 * quality).",
      ],
      known_limitations: [
        "Does not model seasonal semester breaks or competitor price retaliation.",
        "Cash reserve clamps at $0 rather than triggering automatic bankruptcy shutdown.",
      ],
    },
    critiques: [
      {
        id: "crit-competitor-fade",
        severity: "high",
        category: "unrealistic_assumption",
        title: "Assumes rival sustains introductory discount forever",
        explanation:
          "Chains typically run aggressive loss-leader discounts for 8-12 weeks before normalizing prices. Treating rival pricing as constant exaggerates long-run churn.",
        failure_scenario:
          "Cutting prices permanently to match a temporary rival promotion destroys cash reserves unnecessarily.",
        patch_summary: "Add a rival promo fade-out rate so competitor price rises back over time.",
        patch: {
          add_parameters: [
            {
              id: "promo_duration_wks",
              label: "Rival Promo Duration",
              unit: "weeks",
              value: 10,
              min: 4,
              max: 24,
              step: 2,
              uncertainty_pct: 0.2,
              description: "Week around which the competitor begins normalizing prices (+$1.10).",
            },
          ],
          add_auxiliaries: [
            {
              id: "effective_rival_price",
              label: "Effective Rival Price",
              unit: "USD",
              equation:
                "competitor_price + 1.1 * 0.5 * (1 + tanh(0.45 * (t - promo_duration_wks)))",
              description: "Competitor price rising $1.10 after promotional window ends.",
            },
          ],
          update_equations: {
            price_shock: "max(0, cup_price - effective_rival_price)",
          },
          update_bounds: {},
          add_feedback_loops: [],
        },
      },
      {
        id: "crit-quality-cash-link",
        severity: "medium",
        category: "missing_feedback_loop",
        title: "Missing cash-crunch quality degradation loop",
        explanation:
          "When cash reserves drop below $3,000, small shops cut staffing and bean quality—creating a death spiral not captured when quality_index is held exogenous.",
        failure_scenario:
          "Low cash reserves silently drag down service quality, accelerating defection right when the shop needs loyalty most.",
        patch_summary: "Couple effective loyalty building to cash-reserve health below $4,000.",
        patch: {
          add_parameters: [],
          add_auxiliaries: [
            {
              id: "cash_health",
              label: "Cash Health Factor",
              unit: "0-1",
              equation: "clamp(cash_reserve / 4000, 0.25, 1)",
              description: "Operational stability multiplier that drops when cash falls below $4k.",
            },
          ],
          update_equations: {
            brand_loyalty:
              "0.25 * (quality_index * cash_health * 100 - brand_loyalty) - 4.5 * price_shock * (brand_loyalty / 100)",
          },
          update_bounds: {},
          add_feedback_loops: [
            {
              id: "R2",
              name: "Cash-Crunch Death Spiral",
              type: "reinforcing",
              nodes: ["cash_reserve", "cash_health", "brand_loyalty", "daily_customers"],
              explanation: "Depleting cash degrades shop experience, lowering loyalty and further shrinking cash flow.",
            },
          ],
        },
      },
    ],
  },
  {
    id: "finals-burnout",
    chipLabel: "Finals cramming vs. sleep",
    prompt:
      "A university student has 14 days until final exams. Studying longer hours raises short-term coverage, but cutting sleep builds cognitive fatigue that ruins retention and triggers a panic-cramming burnout spiral.",
    model: {
      id: "finals-burnout",
      title: "Finals Week Study Sprint vs. Sleep Burnout",
      summary:
        "Models the nonlinear trade-off between raw study hours, active recall efficiency, and sleep-deprivation fatigue over a 14-day exam countdown.",
      domain: "Cognitive Dynamics",
      time_unit: "days",
      horizon: 14,
      dt: 0.2,
      primary_stock_id: "exam_readiness",
      stocks: [
        {
          id: "exam_readiness",
          label: "Exam Readiness",
          unit: "%",
          initial: 28,
          min: 0,
          max: 100,
          equation: "effective_learning - forgetting_rate",
          description: "Mastery of exam material actually retrievable under test pressure (0-100%).",
        },
        {
          id: "cognitive_fatigue",
          label: "Cognitive Fatigue",
          unit: "index",
          initial: 20,
          min: 0,
          max: 100,
          equation: "fatigue_buildup - sleep_recovery",
          description: "Accumulated mental exhaustion impairing focus and memory consolidation.",
        },
        {
          id: "sleep_debt",
          label: "Cumulative Sleep Debt",
          unit: "hrs",
          initial: 4,
          min: 0,
          max: 45,
          equation: "max(0, 7.8 - sleep_hours) - 0.55 * max(0, sleep_hours - 7.8)",
          description: "Rolling deficit below the 7.8-hour cognitive baseline.",
        },
      ],
      parameters: [
        {
          id: "study_hours",
          label: "Daily Study Hours",
          unit: "hrs/day",
          value: 9.5,
          min: 2,
          max: 15,
          step: 0.5,
          uncertainty_pct: 0.1,
          description: "Planned focused study hours per day.",
        },
        {
          id: "sleep_hours",
          label: "Nightly Sleep",
          unit: "hrs/night",
          value: 6.0,
          min: 3.5,
          max: 9.5,
          step: 0.5,
          uncertainty_pct: 0.1,
          description: "Actual sleep duration per night.",
        },
        {
          id: "active_recall_share",
          label: "Active Recall Ratio",
          unit: "0-1",
          value: 0.55,
          min: 0.1,
          max: 0.95,
          step: 0.05,
          uncertainty_pct: 0.12,
          description: "Fraction of study spent on practice problems vs. passive rereading.",
        },
        {
          id: "caffeine_dose",
          label: "Daily Caffeine Boost",
          unit: "cups",
          value: 2.5,
          min: 0,
          max: 6,
          step: 0.5,
          uncertainty_pct: 0.12,
          description: "Coffee/energy drink intake masking short-term tiredness.",
        },
      ],
      auxiliaries: [
        {
          id: "focus_efficiency",
          label: "Cognitive Focus Efficiency",
          unit: "0-1",
          equation:
            "clamp((1 - 0.0085 * cognitive_fatigue) * (0.55 + 0.65 * active_recall_share) * (1 + 0.04 * min(caffeine_dose, 3)), 0.08, 1.25)",
          description: "Retention yielded per hour of study after fatigue penalty.",
        },
        {
          id: "effective_learning",
          label: "Daily Mastery Gain",
          unit: "%/day",
          equation:
            "1.55 * study_hours * focus_efficiency * (1 - exam_readiness / 112)",
          description: "Net exam mastery gained today with diminishing returns near 100%.",
        },
        {
          id: "forgetting_rate",
          label: "Memory Decay",
          unit: "%/day",
          equation: "exam_readiness * (0.035 + 0.0018 * sleep_debt)",
          description: "Unconsolidated material lost each day; worsens sharply under sleep debt.",
        },
        {
          id: "fatigue_buildup",
          label: "Daily Fatigue Load",
          unit: "idx/day",
          equation: "1.9 * study_hours + 0.45 * sleep_debt + 1.1 * max(0, caffeine_dose - 2.5)",
          description: "Exhaustion from long study blocks, sleep debt, and excess caffeine.",
        },
        {
          id: "sleep_recovery",
          label: "Overnight Recovery",
          unit: "idx/day",
          equation: "0.32 * cognitive_fatigue * clamp(sleep_hours / 8, 0.25, 1.2)",
          description: "Fatigue cleared during sleep.",
        },
      ],
      feedback_loops: [
        {
          id: "B1",
          name: "Diminishing Cramming Returns",
          type: "balancing",
          nodes: ["cognitive_fatigue", "focus_efficiency", "effective_learning", "exam_readiness"],
          explanation: "Excess study hours build fatigue that cuts per-hour focus efficiency.",
        },
        {
          id: "R1",
          name: "Sleep-Debt Forgetting Spiral",
          type: "reinforcing",
          nodes: ["sleep_debt", "fatigue_buildup", "cognitive_fatigue", "forgetting_rate"],
          explanation: "Cutting sleep compounds debt and fatigue while accelerating forgetting of prior material.",
        },
      ],
      edge_rationales: [
        { source: "sleep_debt", target: "forgetting_rate", rationale: "Sleep deprivation blocks hippocampal memory consolidation." },
        { source: "cognitive_fatigue", target: "focus_efficiency", rationale: "High mental exhaustion turns extra study hours into low-yield rereading." },
      ],
      assumptions: [
        "Baseline restorative sleep requirement is 7.8 hours/night.",
        "Active recall (practice exams) produces up to 2x higher retention than passive rereading.",
      ],
      known_limitations: [
        "Does not model exam-day test anxiety separately from baseline readiness.",
        "Assumes constant daily schedule rather than adaptive rest days.",
      ],
    },
    critiques: [
      {
        id: "crit-caffeine-sleep-penalty",
        severity: "high",
        category: "missing_feedback_loop",
        title: "Caffeine boosts focus without harming sleep quality",
        explanation:
          "High caffeine intake (>2 cups) reduces deep slow-wave sleep quality even if you spend 7 hours in bed, secretly accelerating sleep debt and weakening overnight recovery.",
        failure_scenario:
          "Maxing out caffeine to 5-6 cups looks artificially beneficial in the base model instead of triggering late-week exhaustion.",
        patch_summary: "Penalize effective sleep quality as caffeine exceeds 2 cups/day.",
        patch: {
          add_parameters: [
            {
              id: "caffeine_sleep_penalty",
              label: "Caffeine Sleep Disruption",
              unit: "hrs/cup",
              value: 0.35,
              min: 0.0,
              max: 0.7,
              step: 0.05,
              uncertainty_pct: 0.2,
              description: "Effective restorative sleep lost per cup above 2 cups/day.",
            },
          ],
          add_auxiliaries: [
            {
              id: "effective_sleep",
              label: "Restorative Sleep",
              unit: "hrs/night",
              equation: "max(2.5, sleep_hours - caffeine_sleep_penalty * max(0, caffeine_dose - 2))",
              description: "Actual restorative sleep after late-day caffeine disruption.",
            },
          ],
          update_equations: {
            sleep_debt: "max(0, 7.8 - effective_sleep) - 0.55 * max(0, effective_sleep - 7.8)",
            sleep_recovery: "0.32 * cognitive_fatigue * clamp(effective_sleep / 8, 0.2, 1.2)",
          },
          update_bounds: {},
          add_feedback_loops: [
            {
              id: "R2",
              name: "Caffeine-Insomnia Trap",
              type: "reinforcing",
              nodes: ["sleep_debt", "cognitive_fatigue", "effective_sleep"],
              explanation: "Heavy caffeine degrades restorative sleep, amplifying fatigue and sleep debt.",
            },
          ],
        },
      },
    ],
  },
  {
    id: "urban-bike-lanes",
    chipLabel: "Urban bike lane tipping point",
    prompt:
      "A congested city avenue reallocates one car lane into a protected bike lane and considers a congestion fee. Initially traffic slows, but as more cyclists appear, safety-in-numbers triggers a tipping point that shifts drivers onto bikes and reduces congestion.",
    model: {
      id: "urban-bike-lanes",
      title: "Protected Bike Lane & Mode-Shift Tipping Point",
      summary:
        "Captures the transition dynamics of urban road reallocation: short-term congestion friction vs. the safety-in-numbers cycling adoption tipping point.",
      domain: "Urban Policy",
      time_unit: "months",
      horizon: 36,
      dt: 0.25,
      primary_stock_id: "bike_commuters",
      stocks: [
        {
          id: "car_commuters",
          label: "Car Commuters",
          unit: "k trips/day",
          initial: 42,
          min: 5,
          max: 60,
          equation: "switch_to_car - switch_to_bike",
          description: "Daily corridor commuters driving personal cars (thousands).",
        },
        {
          id: "bike_commuters",
          label: "Bike Commuters",
          unit: "k trips/day",
          initial: 4,
          min: 0.5,
          max: 45,
          equation: "switch_to_bike - switch_to_car",
          description: "Daily corridor commuters biking or using e-bikes (thousands).",
        },
        {
          id: "perceived_safety",
          label: "Perceived Cycling Safety",
          unit: "index",
          initial: 32,
          min: 0,
          max: 100,
          equation: "0.28 * (target_safety - perceived_safety)",
          description: "Public confidence that riding the corridor feels safe (0-100).",
        },
      ],
      parameters: [
        {
          id: "protected_lane_share",
          label: "Protected Lane Investment",
          unit: "0-1",
          value: 0.65,
          min: 0.0,
          max: 1.0,
          step: 0.05,
          uncertainty_pct: 0.1,
          description: "Physical curb-protected separation along the corridor.",
        },
        {
          id: "congestion_fee",
          label: "Peak Congestion Charge",
          unit: "USD",
          value: 4.0,
          min: 0,
          max: 12,
          step: 0.5,
          uncertainty_pct: 0.08,
          description: "Daily toll for single-occupancy cars entering the corridor.",
        },
        {
          id: "ebike_subsidy",
          label: "E-Bike & Bikeshare Support",
          unit: "0-1",
          value: 0.4,
          min: 0,
          max: 1.0,
          step: 0.05,
          uncertainty_pct: 0.14,
          description: "Availability of affordable e-bikes lowering distance/hill barriers.",
        },
        {
          id: "car_capacity",
          label: "Remaining Car Lane Capacity",
          unit: "k trips/day",
          value: 34,
          min: 20,
          max: 50,
          step: 2,
          uncertainty_pct: 0.1,
          description: "Corridor car throughput before severe stop-and-go congestion.",
        },
      ],
      auxiliaries: [
        {
          id: "congestion_index",
          label: "Traffic Congestion",
          unit: "ratio",
          equation: "clamp((car_commuters / car_capacity)^2, 0.2, 3.2)",
          description: "Nonlinear travel delay multiplier as car volume approaches road capacity.",
        },
        {
          id: "target_safety",
          label: "Safety-in-Numbers Target",
          unit: "index",
          equation:
            "clamp(18 + 52 * protected_lane_share + 32 * tanh(bike_commuters / 14) - 8 * max(0, congestion_index - 1.2), 5, 98)",
          description: "Safety driven by physical curb protection plus visibility of fellow cyclists.",
        },
        {
          id: "switch_to_bike",
          label: "Drivers Shifting to Bike",
          unit: "k/month",
          equation:
            "car_commuters * 0.045 * (perceived_safety / 100) * (0.45 + 0.35 * ebike_subsidy + 0.06 * congestion_fee + 0.25 * max(0, congestion_index - 0.9))",
          description: "Monthly mode shift from cars to cycling.",
        },
        {
          id: "switch_to_car",
          label: "Cyclists Reverting to Car",
          unit: "k/month",
          equation:
            "bike_commuters * (0.04 + 0.12 * (1 - perceived_safety / 100)) / (1 + 0.08 * congestion_fee)",
          description: "Cyclists reverting to driving when safety feels low.",
        },
      ],
      feedback_loops: [
        {
          id: "R1",
          name: "Safety-in-Numbers Tipping Loop",
          type: "reinforcing",
          nodes: ["bike_commuters", "target_safety", "perceived_safety", "switch_to_bike"],
          explanation: "More cyclists raise driver awareness and perceived safety, convincing additional drivers to switch.",
        },
        {
          id: "B1",
          name: "Congestion Relief Equilibrium",
          type: "balancing",
          nodes: ["car_commuters", "congestion_index", "switch_to_bike"],
          explanation: "As drivers switch to bikes, remaining road congestion eases, reducing pressure for further shifts.",
        },
      ],
      edge_rationales: [
        { source: "bike_commuters", target: "target_safety", rationale: "Visible cyclist volume creates a well-documented safety-in-numbers effect." },
        { source: "car_commuters", target: "congestion_index", rationale: "Road delay rises quadratically near lane capacity." },
      ],
      assumptions: [
        "Total corridor demand is conserved at 46,000 daily trips across car and bike modes.",
        "Weather seasonality is averaged out over the 36-month planning horizon.",
      ],
      known_limitations: [
        "Omits public transit as a third modal alternative.",
        "Assumes uniform commute distance; long-distance suburban commuters have lower bike elasticity.",
      ],
    },
    critiques: [
      {
        id: "crit-induced-demand",
        severity: "high",
        category: "missing_feedback_loop",
        title: "Ignores induced driving demand when congestion eases",
        explanation:
          "When cycling shifts free up car lanes and lower congestion_index below 0.9, latent regional drivers re-route onto the avenue—partially refilling car volume unless congestion pricing holds them back.",
        failure_scenario:
          "Without a congestion fee, freed road space attracts new cars, keeping corridor traffic stubbornly high.",
        patch_summary: "Add an induced car-demand inflow activated whenever congestion drops below 1.0.",
        patch: {
          add_parameters: [
            {
              id: "induced_demand_rate",
              label: "Induced Car Demand",
              unit: "k/month",
              value: 1.4,
              min: 0,
              max: 3.5,
              step: 0.2,
              uncertainty_pct: 0.2,
              description: "Latent regional drivers attracted when corridor congestion eases.",
            },
          ],
          add_auxiliaries: [
            {
              id: "induced_cars",
              label: "Latent Car Inflow",
              unit: "k/month",
              equation:
                "induced_demand_rate * max(0, 1.05 - congestion_index) * (1 - car_commuters / 60) / (1 + 0.15 * congestion_fee)",
              description: "New car trips induced by open road capacity, damped by congestion fees.",
            },
          ],
          update_equations: {
            car_commuters: "switch_to_car - switch_to_bike + induced_cars",
          },
          update_bounds: {},
          add_feedback_loops: [
            {
              id: "B2",
              name: "Induced Traffic Refill",
              type: "balancing",
              nodes: ["car_commuters", "congestion_index", "induced_cars"],
              explanation: "Lower congestion attracts latent regional drivers back onto the avenue.",
            },
          ],
        },
      },
    ],
  },
];
