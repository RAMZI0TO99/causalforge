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
    "chipLabel": "Campus dining (live AI)",
    "prompt": "A university dining hall suffers 30-minute lunch lines while sitting empty at 2 PM. Offering an off-peak meal discount shifts students out of peak hours, reducing wait times and improving satisfaction, though very steep discounts squeeze the dining budget.",
    "model": {
      "id": "live-campus-dining",
      "title": "University Dining Hall Peak‑Load Management",
      "summary": "Models how an off‑peak meal discount shifts student arrivals, reduces lunch‑line length, and impacts the dining hall budget.",
      "domain": "operations_management",
      "time_unit": "days",
      "horizon": 100,
      "dt": 0.5,
      "primary_stock_id": "students_in_line",
      "stocks": [
        {
          "id": "students_in_line",
          "label": "Students in Line",
          "unit": "students",
          "initial": 200,
          "min": 0,
          "max": 1000,
          "equation": "effective_arrival_rate - service_rate*students_in_line",
          "description": "Number of students waiting for lunch."
        },
        {
          "id": "students_seated",
          "label": "Students Seated",
          "unit": "students",
          "initial": 0,
          "min": 0,
          "max": 1200,
          "equation": "service_rate*students_in_line - exit_rate*students_seated",
          "description": "Students currently eating."
        },
        {
          "id": "budget",
          "label": "Dining Budget",
          "unit": "USD",
          "initial": 50000,
          "min": 0,
          "max": 200000,
          "equation": "revenue_per_student*students_seated - discount_rate*revenue_per_student*students_seated",
          "description": "Net cash available for the dining operation."
        }
      ],
      "parameters": [
        {
          "id": "arrival_rate_peak",
          "label": "Peak Arrival Rate",
          "unit": "students/day",
          "value": 800,
          "min": 400,
          "max": 1200,
          "step": 20,
          "uncertainty_pct": 0.15,
          "description": "Baseline number of students arriving per day during lunch."
        },
        {
          "id": "service_rate",
          "label": "Service Rate",
          "unit": "1/day",
          "value": 0.8,
          "min": 0.3,
          "max": 1.5,
          "step": 0.05,
          "uncertainty_pct": 0.12,
          "description": "Fraction of waiting students served per day."
        },
        {
          "id": "exit_rate",
          "label": "Exit Rate",
          "unit": "1/day",
          "value": 0.9,
          "min": 0.4,
          "max": 1.2,
          "step": 0.05,
          "uncertainty_pct": 0.1,
          "description": "Rate at which seated students finish their meals."
        },
        {
          "id": "revenue_per_meal",
          "label": "Revenue per Meal",
          "unit": "USD",
          "value": 12,
          "min": 5,
          "max": 20,
          "step": 0.5,
          "uncertainty_pct": 0.08,
          "description": "Full price revenue earned per student meal."
        },
        {
          "id": "base_discount",
          "label": "Base Discount",
          "unit": "fraction",
          "value": 0.05,
          "min": 0,
          "max": 0.2,
          "step": 0.01,
          "uncertainty_pct": 0.1,
          "description": "Minimum discount applied regardless of line length."
        },
        {
          "id": "max_discount",
          "label": "Maximum Discount",
          "unit": "fraction",
          "value": 0.3,
          "min": 0.2,
          "max": 0.5,
          "step": 0.01,
          "uncertainty_pct": 0.12,
          "description": "Upper bound of discount when line is long."
        },
        {
          "id": "k_discount",
          "label": "Discount Sensitivity",
          "unit": "1/student",
          "value": 0.01,
          "min": 0.001,
          "max": 0.05,
          "step": 0.001,
          "uncertainty_pct": 0.2,
          "description": "How sharply discount rises with line length."
        },
        {
          "id": "line_threshold",
          "label": "Line Threshold",
          "unit": "students",
          "value": 300,
          "min": 100,
          "max": 600,
          "step": 10,
          "uncertainty_pct": 0.15,
          "description": "Line length at which discount begins to increase."
        }
      ],
      "auxiliaries": [
        {
          "id": "discount_rate",
          "label": "Effective Discount Rate",
          "unit": "fraction",
          "equation": "base_discount + 0.5*(max_discount - base_discount)*(1 + tanh(k_discount*(students_in_line - line_threshold)))",
          "description": "Smoothly increases discount as the line grows, bounded between base and max."
        },
        {
          "id": "effective_arrival_rate",
          "label": "Adjusted Arrival Rate",
          "unit": "students/day",
          "equation": "arrival_rate_peak * (1 - discount_rate)",
          "description": "Higher discounts shift arrivals to off‑peak, reducing peak inflow."
        },
        {
          "id": "revenue_per_student",
          "label": "Revenue per Student (after discount)",
          "unit": "USD",
          "equation": "revenue_per_meal * (1 - discount_rate)",
          "description": "Net revenue earned per seated student."
        }
      ],
      "feedback_loops": [
        {
          "id": "discount_balancing",
          "name": "Discount Reduces Line Length",
          "type": "balancing",
          "nodes": [
            "students_in_line",
            "discount_rate",
            "effective_arrival_rate"
          ],
          "explanation": "Longer lines raise the discount, which lowers the effective arrival rate, thereby shortening the line."
        },
        {
          "id": "budget_reinforcing",
          "name": "Budget Pressure Increases Discount",
          "type": "reinforcing",
          "nodes": [
            "budget",
            "discount_rate"
          ],
          "explanation": "A shrinking budget encourages higher discounts, which further cut revenue and can erode the budget."
        }
      ],
      "edge_rationales": [
        {
          "source": "students_in_line",
          "target": "discount_rate",
          "rationale": "Line length feeds the smooth discount function."
        },
        {
          "source": "discount_rate",
          "target": "effective_arrival_rate",
          "rationale": "Higher discount shifts arrivals away from peak."
        },
        {
          "source": "effective_arrival_rate",
          "target": "students_in_line",
          "rationale": "Adjusted arrivals add to the line."
        },
        {
          "source": "students_in_line",
          "target": "students_seated",
          "rationale": "Served students move from line to seated."
        },
        {
          "source": "students_seated",
          "target": "budget",
          "rationale": "Seated students generate revenue (minus discount)."
        },
        {
          "source": "budget",
          "target": "discount_rate",
          "rationale": "Low budget can trigger higher discounts (policy)."
        }
      ],
      "assumptions": [
        "Student arrival response to discount is linear in the discount factor.",
        "Service capacity is proportional to the number waiting.",
        "Discount policy reacts smoothly to line length without abrupt jumps."
      ],
      "known_limitations": [
        "Ignores stochastic daily variations in student schedules.",
        "Does not model off‑peak demand explicitly, only its effect on peak arrivals."
      ]
    },
    "critiques": [
      {
        "id": "service-capacity-linear-flaw",
        "severity": "high",
        "category": "unrealistic_assumption",
        "title": "Service rate scales linearly with queue length, ignoring staff limits",
        "explanation": "The equation `service_rate*students_in_line` implies that if 1000 students are in line, the service throughput is 800 students/day. However, service capacity is constrained by the number of cashiers/servers, not the queue length. This linear assumption leads to unrealistic rapid clearance of large queues and fails to capture the bottleneck effect when demand exceeds physical service capacity.",
        "failure_scenario": "During a sudden surge (e.g., exam week), the model predicts the line clears quickly because service rate scales with queue size, whereas in reality, the line would grow indefinitely or clear very slowly due to fixed staff capacity.",
        "patch_summary": "Introduces a maximum service capacity parameter and uses a min function to cap the service rate, reflecting physical staff limitations.",
        "patch": {
          "add_parameters": [
            {
              "id": "max_service_capacity",
              "label": "Max Service Capacity",
              "unit": "students/day",
              "value": 500,
              "min": 200,
              "max": 1000,
              "step": 10,
              "uncertainty_pct": 0.1,
              "description": "Maximum number of students that can be served per day regardless of queue length."
            }
          ],
          "add_auxiliaries": [
            {
              "id": "effective_service_rate",
              "label": "Effective Service Rate",
              "unit": "students/day",
              "equation": "min(service_rate*students_in_line, max_service_capacity)",
              "description": "Service throughput capped by physical capacity."
            }
          ],
          "update_equations": {
            "students_in_line": "effective_arrival_rate - effective_service_rate",
            "students_seated": "effective_service_rate - exit_rate*students_seated"
          },
          "update_bounds": {},
          "add_feedback_loops": []
        }
      },
      {
        "id": "arrival-delay-missing",
        "severity": "medium",
        "category": "delay_or_unit_gap",
        "title": "Instantaneous arrival response to discount lacks behavioral delay",
        "explanation": "The `effective_arrival_rate` changes instantly with `discount_rate`. In reality, students plan meals in advance or react to discounts over days. This lack of delay causes the system to oscillate or respond too sharply, failing to capture the inertia in student behavior. The simulation shows a smooth rise, but real-world data would show lagged response.",
        "failure_scenario": "If the discount is increased suddenly, the model predicts an immediate drop in arrivals, but in reality, it takes several days for students to adjust their schedules, leading to a temporary spike in line length that the model misses.",
        "patch_summary": null,
        "patch": null
      }
    ],
    "capturedTelemetry": {
      "architectModel": "openai/gpt-oss-120b",
      "repairAttempts": 1,
      "latencyMs": 9584,
      "cached": false,
      "source": "live",
      "warnings": [],
      "criticModel": "qwen/qwen3.8-27b",
      "criticLatencyMs": 3352
    }
  },
  {
    "id": "live-oss-burnout",
    "chipLabel": "OSS burnout (live AI)",
    "prompt": "A popular open-source library gains GitHub stars quickly. More users open bug reports and PRs faster than a solo maintainer can triage them, building backlog and maintainer burnout unless onboarding documentation converts users into co-maintainers.",
    "model": {
      "id": "live-oss-burnout",
      "title": "Open‑source library maintainer capacity and backlog dynamics",
      "summary": "Models how GitHub stars drive issue/PR inflow, creating backlog that can cause maintainer burnout unless users are converted to co‑maintainers via onboarding documentation.",
      "domain": "software_engineering",
      "time_unit": "days",
      "horizon": 100,
      "dt": 0.5,
      "primary_stock_id": "backlog",
      "stocks": [
        {
          "id": "stars",
          "label": "GitHub Stars",
          "unit": "count",
          "initial": 100,
          "min": 0,
          "max": 10000,
          "equation": "growth_rate*stars",
          "description": "Cumulative stars grow proportionally to current popularity."
        },
        {
          "id": "backlog",
          "label": "Issue/PR Backlog",
          "unit": "count",
          "initial": 20,
          "min": 0,
          "max": 5000,
          "equation": "report_inflow - triage_outflow",
          "description": "Unresolved bug reports and pull requests awaiting triage."
        },
        {
          "id": "maintainer_capacity",
          "label": "Effective Maintainer Capacity",
          "unit": "person‑days/day",
          "initial": 5,
          "min": 0,
          "max": 20,
          "equation": "capacity_per_maintainer*co_maintainers + onboarding_flow - burnout_decay*maintainer_capacity",
          "description": "Net capacity after onboarding new co‑maintainers and burnout loss."
        },
        {
          "id": "co_maintainers",
          "label": "Co‑maintainers",
          "unit": "people",
          "initial": 0,
          "min": 0,
          "max": 50,
          "equation": "onboarding_flow",
          "description": "Number of users who have become active co‑maintainers."
        }
      ],
      "parameters": [
        {
          "id": "growth_rate",
          "label": "Star Growth Rate",
          "unit": "1/day",
          "value": 0.02,
          "min": 0.005,
          "max": 0.05,
          "step": 0.001,
          "uncertainty_pct": 0.2,
          "description": "Proportional increase of stars per day."
        },
        {
          "id": "triage_rate_per_capacity",
          "label": "Triage Rate per Capacity",
          "unit": "issues/day per person‑day",
          "value": 1.5,
          "min": 0.5,
          "max": 3,
          "step": 0.1,
          "uncertainty_pct": 0.15,
          "description": "How many backlog items a maintainer can triage per day."
        },
        {
          "id": "report_rate_per_star",
          "label": "Report Rate per Star",
          "unit": "issues/day per star",
          "value": 0.03,
          "min": 0.01,
          "max": 0.1,
          "step": 0.005,
          "uncertainty_pct": 0.2,
          "description": "Rate at which each star generates new bug reports or PRs."
        },
        {
          "id": "onboarding_success",
          "label": "Onboarding Success Rate",
          "unit": "co‑maintainers per day per star",
          "value": 0.001,
          "min": 0.0005,
          "max": 0.005,
          "step": 0.0001,
          "uncertainty_pct": 0.25,
          "description": "Conversion of users to co‑maintainers via documentation."
        },
        {
          "id": "burnout_decay",
          "label": "Burnout Decay Fraction",
          "unit": "1/day",
          "value": 0.02,
          "min": 0.005,
          "max": 0.05,
          "step": 0.001,
          "uncertainty_pct": 0.18,
          "description": "Proportion of capacity lost each day due to burnout."
        },
        {
          "id": "capacity_per_maintainer",
          "label": "Capacity per Maintainer",
          "unit": "person‑days/day",
          "value": 5,
          "min": 2,
          "max": 10,
          "step": 0.5,
          "uncertainty_pct": 0.12,
          "description": "Base daily capacity contributed by each maintainer."
        },
        {
          "id": "max_capacity",
          "label": "Maximum Sustainable Capacity",
          "unit": "person‑days/day",
          "value": 20,
          "min": 10,
          "max": 30,
          "step": 1,
          "uncertainty_pct": 0.2,
          "description": "Upper bound on effective capacity due to tooling limits."
        }
      ],
      "auxiliaries": [
        {
          "id": "report_inflow",
          "label": "New Report Inflow",
          "unit": "issues/day",
          "equation": "report_rate_per_star*stars",
          "description": "External generation of new issues/PRs driven by popularity."
        },
        {
          "id": "triage_outflow",
          "label": "Triage Outflow",
          "unit": "issues/day",
          "equation": "min(backlog,triage_rate_per_capacity*maintainer_capacity)",
          "description": "Issues resolved per day limited by backlog and capacity."
        },
        {
          "id": "onboarding_flow",
          "label": "Onboarding Flow",
          "unit": "people/day",
          "equation": "onboarding_success*stars*(1 - clamp(maintainer_capacity/max_capacity,0,1))",
          "description": "Conversion of users to co‑maintainers, higher when capacity is low."
        }
      ],
      "feedback_loops": [
        {
          "id": "loop1",
          "name": "Popularity‑Report Reinforcing Loop",
          "type": "reinforcing",
          "nodes": [
            "stars",
            "report_inflow",
            "backlog"
          ],
          "explanation": "More stars generate more reports, increasing backlog, which can attract further attention and stars."
        },
        {
          "id": "loop2",
          "name": "Backlog‑Burnout Balancing Loop",
          "type": "balancing",
          "nodes": [
            "backlog",
            "burnout_decay",
            "maintainer_capacity"
          ],
          "explanation": "Growing backlog raises burnout, reducing capacity, which slows triage and lets backlog grow slower eventually."
        },
        {
          "id": "loop3",
          "name": "Onboarding‑Capacity Reinforcing Loop",
          "type": "reinforcing",
          "nodes": [
            "backlog",
            "onboarding_flow",
            "co_maintainers",
            "maintainer_capacity"
          ],
          "explanation": "Higher backlog triggers more onboarding, adding co‑maintainers and restoring capacity."
        }
      ],
      "edge_rationales": [
        {
          "source": "stars",
          "target": "report_inflow",
          "rationale": "Stars drive user activity that creates new issues."
        },
        {
          "source": "report_inflow",
          "target": "backlog",
          "rationale": "New issues add to the backlog."
        },
        {
          "source": "maintainer_capacity",
          "target": "triage_outflow",
          "rationale": "Higher capacity allows faster triage of backlog."
        },
        {
          "source": "triage_outflow",
          "target": "backlog",
          "rationale": "Triage removes items from backlog."
        },
        {
          "source": "backlog",
          "target": "burnout_decay",
          "rationale": "Larger backlog increases stress, raising burnout rate."
        },
        {
          "source": "burnout_decay",
          "target": "maintainer_capacity",
          "rationale": "Burnout reduces effective capacity."
        },
        {
          "source": "stars",
          "target": "onboarding_flow",
          "rationale": "More users provide a larger pool for conversion."
        },
        {
          "source": "maintainer_capacity",
          "target": "onboarding_flow",
          "rationale": "Low capacity encourages onboarding to boost capacity."
        }
      ],
      "assumptions": [
        "Stars grow exponentially without saturation within the horizon.",
        "Report inflow scales linearly with current star count.",
        "Maintainer capacity is limited by both existing co‑maintainers and a hard tool‑based ceiling.",
        "Burnout reduces capacity proportionally to current capacity.",
        "Onboarding is more effective when existing capacity is low."
      ],
      "known_limitations": [
        "No explicit modeling of code quality or external contributions beyond onboarding.",
        "Saturation effects for star growth are omitted, potentially over‑estimating long‑term popularity."
      ]
    },
    "critiques": [
      {
        "id": "crit-1",
        "severity": "high",
        "category": "missing_feedback_loop",
        "title": "Unmodeled Backlog‑Star Feedback",
        "explanation": "The model lacks a direct link from backlog to star growth; in reality, a large, visible backlog can deter new stars, yet the simulation shows stars grow to 738.91 while backlog remains low, masking a potential cliff effect.",
        "failure_scenario": "During a major release, a sudden backlog spike could cause star decline, but the model predicts continued growth.",
        "patch_summary": "Adds a negative backlog influence on star growth via a new auxiliary.",
        "patch": {
          "add_parameters": [],
          "add_auxiliaries": [
            {
              "id": "backlog_star_penalty",
              "label": "Backlog Star Penalty",
              "unit": "1/day",
              "equation": "0.0001*backlog",
              "description": "Reduces star growth proportionally to backlog size."
            }
          ],
          "update_equations": {
            "stars": "growth_rate*stars - backlog_star_penalty*stars"
          },
          "update_bounds": {},
          "add_feedback_loops": []
        }
      },
      {
        "id": "crit-2",
        "severity": "medium",
        "category": "delay_or_unit_gap",
        "title": "Instantaneous Onboarding Flow",
        "explanation": "Onboarding_flow is computed instantly from stars and capacity, ignoring realistic onboarding delays; the simulation shows co_maintainers rising to 0.52 within 10.5 days, unrealistic for documentation-based conversion.",
        "failure_scenario": "A community with slow documentation updates would see delayed onboarding, but the model overestimates early capacity gains.",
        "patch_summary": null,
        "patch": null
      }
    ],
    "capturedTelemetry": {
      "architectModel": "openai/gpt-oss-120b",
      "repairAttempts": 1,
      "latencyMs": 8784,
      "cached": false,
      "source": "live",
      "warnings": [],
      "criticModel": "openai/gpt-oss-20b",
      "criticLatencyMs": 1497
    }
  }
];
