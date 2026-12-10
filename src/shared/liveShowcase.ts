import type { CausalModel, Critique, PipelineTelemetry } from "../engine/schema.ts";

export interface LiveCompiledWorld {
  id: string;
  chipLabel: string;
  prompt: string;
  model: CausalModel;
  critiques: Critique[];
  capturedTelemetry: PipelineTelemetry;
}

export const LIVE_COMPILED_WORLDS: LiveCompiledWorld[] = [
  {
    "id": "live-campus-dining",
    "chipLabel": "Campus dining (AI run)",
    "prompt": "A university dining hall suffers 30-minute lunch lines while sitting empty at 2 PM. Offering an off-peak meal discount shifts students out of peak hours, reducing wait times and improving satisfaction, though very steep discounts squeeze the dining budget.",
    "model": {
      "id": "live-campus-dining",
      "title": "University Dining Hall Peak‑Off‑Peak Discount Dynamics",
      "summary": "Models how an off‑peak meal discount shifts student arrivals, reduces lunch‑hour queues, and impacts the dining hall budget through service capacity and satisfaction feedbacks.",
      "domain": "education",
      "time_unit": "minutes",
      "horizon": 120,
      "dt": 0.5,
      "primary_stock_id": "waiting_queue",
      "stocks": [
        {
          "id": "waiting_queue",
          "label": "Waiting Queue",
          "unit": "students",
          "initial": 20,
          "min": 0,
          "max": 200,
          "equation": "effective_arrival - service_flow",
          "description": "Number of students currently waiting for lunch."
        },
        {
          "id": "served_total",
          "label": "Served Total",
          "unit": "students",
          "initial": 0,
          "min": 0,
          "max": 10000,
          "equation": "service_flow",
          "description": "Cumulative number of meals served."
        },
        {
          "id": "budget",
          "label": "Dining Budget",
          "unit": "dollars",
          "initial": 5000,
          "min": 0,
          "max": 20000,
          "equation": "price*(1-discount_rate)*service_flow - cost_per_meal*service_flow + satisfaction*donation_rate",
          "description": "Net cash balance of the dining operation."
        }
      ],
      "parameters": [
        {
          "id": "price",
          "label": "Meal Price",
          "unit": "$/meal",
          "value": 8,
          "min": 5,
          "max": 15,
          "step": 0.5,
          "uncertainty_pct": 0.1,
          "description": "Regular price charged per meal."
        },
        {
          "id": "discount_rate",
          "label": "Discount Rate",
          "unit": "fraction",
          "value": 0.15,
          "min": 0,
          "max": 0.5,
          "step": 0.01,
          "uncertainty_pct": 0.12,
          "description": "Proportion of price reduced during off‑peak discount."
        },
        {
          "id": "cost_per_meal",
          "label": "Cost per Meal",
          "unit": "$/meal",
          "value": 5,
          "min": 3,
          "max": 7,
          "step": 0.1,
          "uncertainty_pct": 0.08,
          "description": "Variable cost incurred to prepare one meal."
        },
        {
          "id": "peak_arrival",
          "label": "Peak Arrival Rate",
          "unit": "students/min",
          "value": 4,
          "min": 1,
          "max": 8,
          "step": 0.1,
          "uncertainty_pct": 0.15,
          "description": "Student arrival flow during the 12‑2 PM lunch window without discount."
        },
        {
          "id": "offpeak_arrival",
          "label": "Off‑Peak Arrival Rate",
          "unit": "students/min",
          "value": 1,
          "min": 0.2,
          "max": 3,
          "step": 0.05,
          "uncertainty_pct": 0.2,
          "description": "Student arrival flow outside the lunch window (e.g., after 2 PM)."
        },
        {
          "id": "discount_effectiveness",
          "label": "Discount Effectiveness",
          "unit": "1/fraction",
          "value": 15,
          "min": 5,
          "max": 30,
          "step": 1,
          "uncertainty_pct": 0.1,
          "description": "Steepness of the shift from peak to off‑peak arrivals as discount rises."
        },
        {
          "id": "base_capacity",
          "label": "Base Service Capacity",
          "unit": "students/min",
          "value": 5,
          "min": 2,
          "max": 10,
          "step": 0.2,
          "uncertainty_pct": 0.12,
          "description": "Maximum number of meals that can be served per minute under full staffing."
        },
        {
          "id": "budget_threshold",
          "label": "Budget Threshold for Full Capacity",
          "unit": "dollars",
          "value": 8000,
          "min": 4000,
          "max": 12000,
          "step": 200,
          "uncertainty_pct": 0.15,
          "description": "Budget level at which the dining hall can maintain full service capacity."
        },
        {
          "id": "donation_rate",
          "label": "Satisfaction‑Driven Donation Rate",
          "unit": "$/student",
          "value": 0.5,
          "min": 0.1,
          "max": 2,
          "step": 0.05,
          "uncertainty_pct": 0.2,
          "description": "Additional budget per served student generated by high satisfaction."
        }
      ],
      "auxiliaries": [
        {
          "id": "effective_arrival",
          "label": "Effective Arrival Rate",
          "unit": "students/min",
          "equation": "peak_arrival*(1-0.5*(1+tanh(discount_effectiveness*(discount_rate-0.2)))) + offpeak_arrival*0.5*(1+tanh(discount_effectiveness*(discount_rate-0.2)))",
          "description": "Blends peak and off‑peak arrival flows according to discount magnitude."
        },
        {
          "id": "capacity",
          "label": "Adjusted Service Capacity",
          "unit": "students/min",
          "equation": "base_capacity*clamp(budget/budget_threshold,0,1)",
          "description": "Service capacity scales with available budget."
        },
        {
          "id": "service_flow",
          "label": "Service Flow",
          "unit": "students/min",
          "equation": "min(waiting_queue,capacity)",
          "description": "Number of students served each minute, limited by queue size and capacity."
        },
        {
          "id": "wait_time",
          "label": "Average Wait Time",
          "unit": "minutes",
          "equation": "waiting_queue/capacity",
          "description": "Approximate queue waiting time assuming FIFO service."
        },
        {
          "id": "satisfaction",
          "label": "Student Satisfaction Index",
          "unit": "fraction",
          "equation": "1 - 0.5*(1+tanh(0.8*(wait_time-5)))",
          "description": "Higher when wait times are below ~5 minutes; smooth decreasing function."
        }
      ],
      "feedback_loops": [
        {
          "id": "R1",
          "name": "Dining Budget reinforcing cycle",
          "type": "reinforcing",
          "nodes": [
            "budget",
            "capacity",
            "service_flow"
          ],
          "explanation": "Verified AST feedback cycle: Dining Budget → Adjusted Service Capacity → Service Flow → Dining Budget."
        },
        {
          "id": "R2",
          "name": "Dining Budget reinforcing cycle",
          "type": "reinforcing",
          "nodes": [
            "budget",
            "capacity",
            "wait_time",
            "satisfaction"
          ],
          "explanation": "Verified AST feedback cycle: Dining Budget → Adjusted Service Capacity → Average Wait Time → Student Satisfaction Index → Dining Budget."
        }
      ],
      "edge_rationales": [
        {
          "source": "discount_rate",
          "target": "effective_arrival",
          "rationale": "Discount determines the proportion of arrivals shifted to off‑peak."
        },
        {
          "source": "effective_arrival",
          "target": "waiting_queue",
          "rationale": "Arrivals add to the waiting queue."
        },
        {
          "source": "waiting_queue",
          "target": "service_flow",
          "rationale": "Queue size limits how many can be served each minute."
        },
        {
          "source": "service_flow",
          "target": "served_total",
          "rationale": "Served total accumulates the service flow."
        },
        {
          "source": "service_flow",
          "target": "budget",
          "rationale": "Revenue and cost from each served meal affect the budget."
        },
        {
          "source": "budget",
          "target": "capacity",
          "rationale": "Available budget scales the service capacity."
        },
        {
          "source": "capacity",
          "target": "service_flow",
          "rationale": "Capacity caps the service flow."
        },
        {
          "source": "waiting_queue",
          "target": "wait_time",
          "rationale": "More people waiting increase average wait time."
        },
        {
          "source": "wait_time",
          "target": "satisfaction",
          "rationale": "Longer waits reduce satisfaction."
        },
        {
          "source": "satisfaction",
          "target": "budget",
          "rationale": "Higher satisfaction generates donation revenue."
        }
      ],
      "assumptions": [
        "Student arrivals respond smoothly to discount magnitude.",
        "Service capacity can be approximated as linearly proportional to budget.",
        "Donations are a simple linear function of satisfaction."
      ],
      "known_limitations": [
        "Ignores stochastic spikes in arrivals (e.g., events).",
        "Assumes constant meal cost and price throughout the horizon."
      ]
    },
    "critiques": [
      {
        "id": "missing-queue-saturation",
        "severity": "high",
        "category": "missing_feedback_loop",
        "title": "Arrivals ignore queue length (no balking)",
        "explanation": "The `effective_arrival` equation depends only on `discount_rate` and constants, ignoring `waiting_queue`. In reality, students observe the line and leave if it is too long. The model allows `waiting_queue` to grow to 34.75 without any reduction in arrivals, which is unrealistic for a dining hall where patience is limited.",
        "failure_scenario": "If `peak_arrival` spikes or `base_capacity` drops, the queue grows indefinitely until the 200-student bound, failing to capture the natural self-correction where long lines deter new arrivals.",
        "patch_summary": null,
        "patch": null
      },
      {
        "id": "budget-cliff-capacity",
        "severity": "medium",
        "category": "unrealistic_assumption",
        "title": "Capacity drops to zero if budget hits zero",
        "explanation": "The `capacity` equation uses `clamp(budget/budget_threshold,0,1)`. If `budget` drops to 0 (e.g., due to high costs or low satisfaction), `capacity` becomes 0, causing `service_flow` to be 0 and the queue to grow infinitely. This is a hard cliff that does not reflect reality where a dining hall has minimum operational capacity (staff, equipment) even if the discretionary budget is exhausted.",
        "failure_scenario": "A temporary budget dip to near-zero causes a complete service stoppage, leading to a massive queue spike that may not recover even if the budget recovers, due to the lack of a minimum capacity floor.",
        "patch_summary": "Introduces a minimum capacity floor to prevent service from stopping completely when budget is low.",
        "patch": {
          "add_parameters": [
            {
              "id": "min_capacity_ratio",
              "label": "Minimum Capacity Ratio",
              "unit": "fraction",
              "value": 0.2,
              "min": 0.05,
              "max": 0.5,
              "step": 0.05,
              "uncertainty_pct": 0.1,
              "description": "Minimum fraction of base capacity maintained even if budget is zero."
            }
          ],
          "add_auxiliaries": [],
          "update_equations": {
            "capacity": "base_capacity*(min_capacity_ratio + (1-min_capacity_ratio)*clamp(budget/budget_threshold,0,1))"
          },
          "update_bounds": {},
          "add_feedback_loops": []
        }
      }
    ],
    "capturedTelemetry": {
      "architectModel": "openai/gpt-oss-120b",
      "repairAttempts": 0,
      "latencyMs": 6199,
      "cached": false,
      "source": "recorded_live",
      "warnings": [
        "Removed 2 unverified ghost feedback loop(s) that did not correspond to real directed AST equation cycles."
      ],
      "criticModel": "qwen/qwen3.8-27b",
      "criticLatencyMs": 2240,
      "criticRepairAttempts": 0,
      "verifiedPatches": 1,
      "strippedInvalidPatches": 1
    }
  },
  {
    "id": "live-oss-burnout",
    "chipLabel": "OSS burnout (AI run)",
    "prompt": "A popular open-source library gains GitHub stars quickly. More users open bug reports and PRs faster than a solo maintainer can triage them, building backlog and maintainer burnout unless onboarding documentation converts users into co-maintainers.",
    "model": {
      "id": "live-oss-burnout",
      "title": "Open‑source library stars, backlog, and maintainer capacity dynamics",
      "summary": "Models how GitHub stars drive bug reports, how backlog strains a solo maintainer, and how documentation can convert users into co‑maintainers.",
      "domain": "software_community",
      "time_unit": "weeks",
      "horizon": 100,
      "dt": 0.5,
      "primary_stock_id": "stars",
      "stocks": [
        {
          "id": "stars",
          "label": "GitHub Stars",
          "unit": "stars",
          "initial": 1000,
          "min": 0,
          "max": 100000,
          "equation": "new_stars",
          "description": "Cumulative number of stars the repository has."
        },
        {
          "id": "backlog",
          "label": "Issue/PR Backlog",
          "unit": "tickets",
          "initial": 0,
          "min": 0,
          "max": 5000,
          "equation": "new_reports - triage",
          "description": "Untriaged bug reports and pull requests."
        },
        {
          "id": "maintainer_capacity",
          "label": "Maintainer Capacity",
          "unit": "fraction",
          "initial": 1,
          "min": 0,
          "max": 1,
          "equation": "-burnout + co_maintainer_gain",
          "description": "Effective ability of the maintainer team to triage (1 = full capacity)."
        }
      ],
      "parameters": [
        {
          "id": "growth_rate",
          "label": "Base Star Growth Rate",
          "unit": "1/week",
          "value": 0.04,
          "min": 0.01,
          "max": 0.1,
          "step": 0.005,
          "uncertainty_pct": 0.15,
          "description": "Rate at which each existing star attracts new stars."
        },
        {
          "id": "report_rate_per_star",
          "label": "Report Rate per Star",
          "unit": "1/week",
          "value": 0.025,
          "min": 0.005,
          "max": 0.05,
          "step": 0.001,
          "uncertainty_pct": 0.2,
          "description": "Frequency that a star generates a new bug report or PR."
        },
        {
          "id": "triage_rate_per_capacity",
          "label": "Triage Rate per Capacity",
          "unit": "1/week",
          "value": 0.6,
          "min": 0.2,
          "max": 1,
          "step": 0.05,
          "uncertainty_pct": 0.18,
          "description": "How many tickets a fully available maintainer can process each week."
        },
        {
          "id": "burnout_rate",
          "label": "Burnout Sensitivity",
          "unit": "1/week",
          "value": 0.08,
          "min": 0.02,
          "max": 0.15,
          "step": 0.01,
          "uncertainty_pct": 0.22,
          "description": "Speed at which backlog erodes maintainer capacity."
        },
        {
          "id": "doc_quality",
          "label": "Documentation Quality",
          "unit": "fraction",
          "value": 0.5,
          "min": 0.1,
          "max": 1,
          "step": 0.05,
          "uncertainty_pct": 0.25,
          "description": "Effectiveness of onboarding docs at converting users."
        },
        {
          "id": "onboarding_effectiveness",
          "label": "Onboarding Effectiveness",
          "unit": "fraction",
          "value": 0.3,
          "min": 0.05,
          "max": 0.6,
          "step": 0.05,
          "uncertainty_pct": 0.2,
          "description": "Base probability that a new user becomes a co‑maintainer after reading docs."
        }
      ],
      "auxiliaries": [
        {
          "id": "new_stars",
          "label": "New Stars per Week",
          "unit": "stars/week",
          "equation": "growth_rate * stars * (1 + doc_quality * onboarding_effectiveness)",
          "description": "Reinforced star acquisition; better docs slightly boost visibility."
        },
        {
          "id": "new_reports",
          "label": "New Reports per Week",
          "unit": "tickets/week",
          "equation": "report_rate_per_star * stars",
          "description": "More stars generate more bug reports and pull requests."
        },
        {
          "id": "triage",
          "label": "Triage Capacity per Week",
          "unit": "tickets/week",
          "equation": "triage_rate_per_capacity * maintainer_capacity * (1 - 0.5*(1 + tanh(0.4*(backlog-30))))",
          "description": "Processing slows smoothly when backlog exceeds ~30 tickets."
        },
        {
          "id": "burnout",
          "label": "Capacity Burnout per Week",
          "unit": "fraction/week",
          "equation": "burnout_rate * backlog * (1 - maintainer_capacity)",
          "description": "High backlog and low remaining capacity accelerate burnout."
        },
        {
          "id": "co_maintainer_gain",
          "label": "Capacity Gain from New Co‑maintainers",
          "unit": "fraction/week",
          "equation": "0.01 * doc_quality * onboarding_effectiveness * new_reports",
          "description": "Successful onboarding adds a small amount of capacity each week."
        }
      ],
      "feedback_loops": [
        {
          "id": "loop_reinforcing_stars",
          "name": "Star Attraction Reinforcement",
          "type": "reinforcing",
          "nodes": [
            "stars",
            "new_stars"
          ],
          "explanation": "More stars increase new_stars, which directly raises stars."
        }
      ],
      "edge_rationales": [
        {
          "source": "stars",
          "target": "new_stars",
          "rationale": "Stars drive new star acquisition."
        },
        {
          "source": "new_stars",
          "target": "stars",
          "rationale": "New stars increase the stock of stars."
        },
        {
          "source": "stars",
          "target": "new_reports",
          "rationale": "Each star generates reports."
        },
        {
          "source": "new_reports",
          "target": "backlog",
          "rationale": "Reports add to the backlog."
        },
        {
          "source": "triage",
          "target": "backlog",
          "rationale": "Triage removes tickets from backlog."
        },
        {
          "source": "backlog",
          "target": "burnout",
          "rationale": "Higher backlog raises burnout pressure."
        },
        {
          "source": "burnout",
          "target": "maintainer_capacity",
          "rationale": "Burnout reduces capacity."
        },
        {
          "source": "maintainer_capacity",
          "target": "triage",
          "rationale": "More capacity enables higher triage rate."
        },
        {
          "source": "new_reports",
          "target": "co_maintainer_gain",
          "rationale": "Reports are onboarding opportunities."
        },
        {
          "source": "co_maintainer_gain",
          "target": "maintainer_capacity",
          "rationale": "New co‑maintainers increase capacity."
        }
      ],
      "assumptions": [
        "Star growth is proportional to current stars and modestly boosted by good documentation.",
        "Each star generates reports at a constant per‑star rate.",
        "Triage efficiency declines smoothly when backlog exceeds a threshold.",
        "Burnout depends on both backlog magnitude and already reduced capacity.",
        "Onboarding converts a fixed small fraction of new reporters into co‑maintainers."
      ],
      "known_limitations": [
        "Model aggregates all users; it does not distinguish between casual users and power users.",
        "Capacity is treated as a single scalar, ignoring learning curves of new co‑maintainers.",
        "External factors (e.g., media coverage) that could cause sudden star spikes are omitted."
      ]
    },
    "critiques": [
      {
        "id": "crit-missing_feedback_loop",
        "severity": "high",
        "category": "missing_feedback_loop",
        "title": "Unmodeled Star‑to‑Backlog Feedback",
        "explanation": "The model lacks a direct influence of backlog on star growth. In reality, a large backlog can deter new users, reducing star acquisition. Currently, new_stars depends only on growth_rate, stars, doc_quality, and onboarding_effectiveness, ignoring backlog. This omission causes the model to overestimate star growth when backlog is high, leading to unrealistic peak stars (≈99k) despite a saturated backlog of 5k tickets.",
        "failure_scenario": "During a period where backlog exceeds 4000 tickets, the model still predicts a 4% weekly star growth, whereas empirical data shows a 50% drop in new stars. The simulation will continue to climb to 99k stars, contradicting observed stagnation.",
        "patch_summary": "Add a backlog‑dependent attenuation factor to new_stars, reducing star growth as backlog rises.",
        "patch": {
          "add_parameters": [
            {
              "id": "backlog_impact_factor",
              "label": "Backlog Impact Factor",
              "unit": "1",
              "value": 0.00005,
              "min": 0.00001,
              "max": 0.001,
              "step": 0.00001,
              "uncertainty_pct": 0.1,
              "description": "Factor scaling the reduction of star growth per backlog ticket (0.00001–0.001)."
            }
          ],
          "add_auxiliaries": [
            {
              "id": "backlog_factor",
              "label": "Backlog Attenuation",
              "unit": "dimensionless",
              "equation": "max(0,1 - backlog_impact_factor * backlog)",
              "description": "Reduces star growth proportionally to backlog size, bounded at zero."
            }
          ],
          "update_equations": {
            "new_stars": "growth_rate * stars * (1 + doc_quality * onboarding_effectiveness) * backlog_factor"
          },
          "update_bounds": {},
          "add_feedback_loops": []
        }
      },
      {
        "id": "crit-unrealistic_assumption",
        "severity": "medium",
        "category": "unrealistic_assumption",
        "title": "Triage Efficiency Saturation at 30 Tickets",
        "explanation": "The triage auxiliary uses tanh(0.4*(backlog-30)) to model efficiency decline, which asymptotically approaches zero efficiency as backlog grows, but the coefficient 0.4 and threshold 30 are arbitrary. This causes triage to drop to near zero when backlog is only 50 tickets, unrealistic for a solo maintainer. The model therefore underestimates backlog growth early, leading to a delayed burnout spike.",
        "failure_scenario": "When backlog reaches 50 tickets, triage_rate_per_capacity * maintainer_capacity * (1 - 0.5*(1 + tanh(0.4*(20)))) ≈ 0.6*1*0.5*(1-0.5*(1+0.76)) ≈ 0.06 tickets/week, effectively halting triage. In practice, a maintainer would still triage ~30% of tickets at this backlog.",
        "patch_summary": "Replace the tanh function with a linear decay that starts at backlog 30 and reaches zero efficiency at backlog 200, providing a more realistic triage decline.",
        "patch": {
          "add_parameters": [
            {
              "id": "triage_start_backlog",
              "label": "Triage Start Backlog",
              "unit": "tickets",
              "value": 30,
              "min": 10,
              "max": 100,
              "step": 5,
              "uncertainty_pct": 0.1,
              "description": "Backlog level where triage efficiency begins to decline."
            },
            {
              "id": "triage_end_backlog",
              "label": "Triage End Backlog",
              "unit": "tickets",
              "value": 200,
              "min": 100,
              "max": 500,
              "step": 10,
              "uncertainty_pct": 0.1,
              "description": "Backlog level where triage efficiency reaches zero."
            }
          ],
          "add_auxiliaries": [
            {
              "id": "triage_decay_factor",
              "label": "Triage Decay Factor",
              "unit": "dimensionless",
              "equation": "max(0,1 - (backlog - triage_start_backlog) / (triage_end_backlog - triage_start_backlog))",
              "description": "Linear decay of triage efficiency from 1 to 0 between start and end backlog."
            }
          ],
          "update_equations": {
            "triage": "triage_rate_per_capacity * maintainer_capacity * triage_decay_factor"
          },
          "update_bounds": {},
          "add_feedback_loops": []
        }
      }
    ],
    "capturedTelemetry": {
      "architectModel": "openai/gpt-oss-120b",
      "repairAttempts": 0,
      "latencyMs": 7012,
      "cached": false,
      "source": "recorded_live",
      "warnings": [
        "Removed 2 unverified ghost feedback loop(s) that did not correspond to real directed AST equation cycles."
      ],
      "criticModel": "openai/gpt-oss-20b",
      "criticLatencyMs": 2225,
      "criticRepairAttempts": 0,
      "verifiedPatches": 2,
      "strippedInvalidPatches": 0
    }
  }
];
