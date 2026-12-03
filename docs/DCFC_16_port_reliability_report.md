# Reliability modeling and field validation of a 16-port DC fast charging site

**Technical discussion draft | Revision 2 | 3 December 2026**

## Executive summary

This report defines a hierarchical Weibull reliability model for a shared-DC-bus charging site with two power cabinets, 12 modules per cabinet and eight dedicated ports per cabinet. Telematics, site controller and OCPP/WebSocket (WS) functions are single instances shared across both cabinets. The objective is to predict component and functional reliability, then validate the predictions using six months of field observations.

The reference model distinguishes first persistent loss of function (without restoration), operational failure on demand (PFD), and recurrent persistent failure incidents (AFR). A site can lose full 16-port functionality relatively frequently while remaining capable of serving customers on other ports. All parameters and example observations in this report are synthetic, not vendor specifications or measured network performance.

| Reference function | PFD at age 1 | First-year failure probability | MTTF (yr) | Year-1 AFR |
|---|---|---|---|---|
| Specified port | 1.384% | 17.26% | 3.247 | 0.1895 |
| Full cabinet | 6.211% | 56.88% | 1.029 | 0.8405 |
| Full site | 11.638% | 80.23% | 0.632 | 1.6178 |
| Minimum site | 0.451% | 6.09% | 6.603 | 0.0617 |

**Decision focus:** Validate failure containment at the port, cabinet and site levels; quantify common-cause outages and fallback behavior; collect exposure and restoration data sufficient to refine the Weibull model. The figures above are conditional on the architecture and the assumptions below, including the definition of minimum service as one available 200 kW port.

## 1. Architecture and scope

![Figure 1. Hierarchical functional reliability architecture.](reliability_figures/architecture.png)

Each cabinet has its own DC bus and power bank; no cross-cabinet DC power sharing is assumed. The architecture has 113 modeled functional instances (80 port-local blocks, 24 power modules, six cabinet infrastructure blocks and three shared site blocks). A shared site incident may block 16 ports; a cabinet incident may block eight. A single power module fault does not necessarily cause a port outage.

| Design quantity | Baseline assumption |
|---|---|
| Cabinets / ports | 2 / 16 (8 per cabinet) |
| Modules | 12 per cabinet; 24 total |
| Module rating / installed capacity | 100 kW / 1,200 kW per cabinet |
| Usable output limit | 800 kW per cabinet; 1,600 kW site |
| Reference single-port demand | 200 kW; 2 functioning modules |
| Full simultaneous service | 100 kW × 8 ports per cabinet; 8 functioning modules |
| Shared site functions | 1 telematics, 1 site controller, 1 OCPP/WS stack |

Power ratings are inherited assumptions, not confirmed specifications. Cabinet cooling and cabinet software are independent between cabinets, conditional on the shared site infrastructure. All three site functions are assumed necessary for the reference charging workflow. Utility supply, transformer, payment terminal and external CSMS failures are outside the baseline unless represented in an existing block; expand the boundary as field data require. Safety interlocks and protection functions are not evaluated for safety integrity by this model.

## 2. Reliability metrics and Weibull parameters

| Metric | Definition |
|---|---|
| R(t), F(t) | No-restoration survival and first-failure probability; F(t) = 1 − R(t). |
| PFD | Probability that a valid reference charging demand fails; includes unavailability and transient failures. |
| MTTF | Expected time to first loss of a stated function without restoration. |
| AFP | Probability of first functional failure during a one-year interval, conditional on survival to its start. |
| AFR | Expected recurrent persistent incident count per boundary-year; may exceed 1. |
| Availability / MTTR | Fraction of time functional / mean time to restore functionality. |
| MTBF | Operating exposure between successive functional failure-state entries in a repairable system. |

PFD here is an operational metric, not IEC 61508 safety-integrity PFD. AFP is not AFR, and MTTF is not generally the reciprocal of either metric. With constant hazard λ and no restoration before first failure, MTTF = 1/λ and AFP = 1 − exp(−λ); a Weibull model generally has age-varying hazard.

For component i, with shape βᵢ, characteristic life ηᵢ and age t (years):

**Hᵢ(t) = (t/ηᵢ)^βᵢ ; Rᵢ(t) = exp[−Hᵢ(t)]**

**hᵢ(t) = (βᵢ/ηᵢ)(t/ηᵢ)^(βᵢ−1) ; MTTFᵢ = ηᵢ Γ(1 + 1/βᵢ)**

The conditional probability of failure in the next year is 1 − exp[−Hᵢ(t+1) + Hᵢ(t)]. β < 1 indicates decreasing hazard, β = 1 constant hazard, and β > 1 increasing hazard. Software/communications lifetimes are empirical models of time to operational incident under a defined version, workload and recovery policy, not physical wear-out models.

### 2.1 Baseline component assumptions

The transient probability d is conditional on the block being operational and the function being required for the reference demand. Distinguish it from persistent incidents to avoid double counting.

| Component | Qty | β | η (yr) | MTTR (h) | d (%) | AFP₁ | MTTF (yr) |
|---|---|---|---|---|---|---|---|
| Connector | 16 | 1.8 | 12 | 24 | 0.15 | 1.14% | 10.67 |
| Cable | 16 | 2.2 | 18 | 24 | 0.05 | 0.17% | 15.94 |
| Cable cooling | 16 | 1.5 | 10 | 12 | 0.10 | 3.11% | 9.03 |
| Dispenser software | 16 | 1 | 40 | 1 | 0.30 | 2.47% | 40.00 |
| HMI | 16 | 1.3 | 18 | 8 | 0.10 | 2.31% | 16.62 |
| Power module | 24 | 1.6 | 15 | 24 | 0.03 | 1.30% | 13.45 |
| Cabinet cooling | 2 | 1.8 | 14 | 12 | 0.05 | 0.86% | 12.45 |
| Cabinet software | 2 | 1 | 50 | 1 | 0.15 | 1.98% | 50.00 |
| DC bus / switchgear | 2 | 1.5 | 30 | 24 | 0.02 | 0.61% | 27.08 |
| Telematics | 1 | 1 | 40 | 4 | 0.10 | 2.47% | 40.00 |
| Site controller | 1 | 1 | 50 | 1 | 0.15 | 1.98% | 50.00 |
| OCPP / WebSocket | 1 | 1 | 60 | 0.5 | 0.20 | 1.65% | 60.00 |

## 3. Hierarchical lifetime reliability model

Let S(t), C_c(t) and L_cj(t) represent respectively the shared site infrastructure, cabinet c infrastructure and local port j infrastructure. All are series blocks, formed by multiplying the component survival probabilities within their domain. Cabinet c ∈ {A, B}; port j ∈ {1,…,8} within each cabinet.

- S = R_telematics × R_site-controller × R_OCPP/WS
- C_c = R_cabinet-cooling × R_cabinet-software × R_DC-bus
- L_cj = R_connector × R_cable × R_cable-cooling × R_dispenser-software × R_HMI

### 3.1 Power bank redundancy

For each cabinet separately, let p = R_module(t). B_k(t) is the probability of at least k functioning modules out of 12:

**B_k(t) = Σ[m = k…12] binom(12,m) p^m (1−p)^(12−m)**

With 100 kW/module, k = 2 for an isolated 200 kW port and k = 8 for 800 kW full cabinet demand. The latter tolerates four module failures. The two module banks must not be pooled as a single 24-module bank. Independence of modules is conditional on shared cooling, bus and control functions.

Define internal cabinet functions (excluding site blocks):

**U_c = C_c × B_8 × ∏[j=1…8] L_cj** (full eight-port service)

**V_c = C_c × B_2 × {1 − ∏[j=1…8](1−L_cj)}** (minimum 200 kW service)

### 3.2 Functional reliability equations

| Function X | Reliability R_X(t) |
|---|---|
| Specified port c,j | S × C_c × B_2 × L_cj |
| Full cabinet c | S × U_c |
| Minimum cabinet c | S × V_c |
| Full site (16 ports) | S × U_A × U_B |
| Minimum service in both cabinets | S × V_A × V_B |
| Minimum site (any 200 kW port) | S × [1 − (1−V_A)(1−V_B)] |

All shared site components appear only once in each expression. The minimum-site reliability cannot exceed S, even if both cabinet domains are ideal. The specified-port formula assumes sufficient unallocated power; concurrent sessions require a load and allocation model.

### 3.3 Lifetime numerical results

For each boundary X, AFP in year one is 1 − R_X(1); conditional year-two AFP is 1 − R_X(2)/R_X(1); MTTF is the integral of R_X(t) from zero to infinity. Numerical quadrature is used because mixed Weibull shapes and k-out-of-n blocks generally do not yield a simple closed form.

| Failure boundary | First 6 mo. | Year 1 AFP | Year 2 AFP | MTTF (yr) |
|---|---|---|---|---|
| Specified port | 7.90% | 17.26% | 23.34% | 3.247 |
| Full cabinet | 28.82% | 56.88% | 73.46% | 1.029 |
| Minimum cabinet | 4.45% | 9.19% | 10.80% | 5.371 |
| Full site | 47.75% | 80.23% | 92.51% | 0.632 |
| Both cabinets minimum | 5.83% | 12.29% | 15.37% | 4.139 |
| Minimum site | 3.06% | 6.09% | 6.53% | 6.603 |

![Figure 2. Nonrepairable reference reliability versus age.](reliability_figures/reliability_curves.png)

The 80.23% first-year probability of any persistent full-site service loss does not imply 80.23% downtime: it describes the first loss of the strict all-16-port, 1.6 MW service boundary without restoration. Loss of minimum site service has a 6.09% first-year probability under the same reference assumptions.

## 4. Operational probability of failure on demand

Weibull lifetime distributions do not determine customer demand reliability by themselves. Persistent unavailability depends on restoration time; transient demand failures require separate probabilities. For short restoration relative to changes in hazard, use the quasi-steady approximation with h in per year and τ = MTTR/8760 in years:

**qᵢ(t) ≈ hᵢ(t)τᵢ / [1 + hᵢ(t)τᵢ] ; Aᵢ(t) = 1 − qᵢ(t)**

**sᵢ(t) = Aᵢ(t)(1−dᵢ)**

Replace each component Rᵢ with sᵢ in the functional reliability equations to obtain demand success S_X(t); PFD_X = 1 − S_X. Replace each Rᵢ with Aᵢ for approximate time availability. This approximation assumes demands sample the state without arrival-time bias. For simultaneous demands, shared transient failures are treated as common to the reference joint demand; local failures are independent. Minimum service assumes ideal selection of a capable port, not random selection by a customer.

### 4.1 Port and system PFD at age one

| Boundary | PFD | Demand success | Time availability |
|---|---|---|---|
| Specified port | 1.384% | 98.616% | 99.9774% |
| Full cabinet | 6.211% | 93.789% | 99.8640% |
| Minimum cabinet | 0.675% | 99.325% | 99.9937% |
| Full site | 11.638% | 88.362% | 99.7295% |
| Both cabinets minimum | 0.898% | 99.102% | 99.9888% |
| Minimum site | 0.451% | 99.549% | 99.9985% |

For every port P01–P16, the identical baseline yields 1.384% PFD, 7.90% six-month first-failure probability, 17.26% first-year failure probability and 3.247 years MTTF. Actual measured values should vary with exposure, operating conditions and individual component histories. The port-by-port validation table in Section 7 reports the prediction for every port.

At age one, site-domain demand success is 99.5492%, cabinet infrastructure demand success 99.7753% and port-local demand success 99.2857%. A 2-of-12 bank has negligible independent module failure probability for the isolated demand. Sequential attribution of port PFD (shared first, cabinet second, local third) assigns approximately 32.6%, 16.2% and 51.3% of port PFD to those three domains, respectively; this is an attribution convention, not measured root-cause proportions.

## 5. Repairable-system AFR and MTBF

Define N_X(t) as cumulative entries into functional failure state X. AFR_X(t) = E[N_X(t+1) − N_X(t)], in incidents per boundary-year. A failed component that reduces reserve capacity without changing the functional state is not necessarily a functional incident. Count entry into failure once, not every alarm or affected port at site level.

For independent up/down components and a coherent functional structure, use a quasi-steady minimal-repair approximation. Define the pivotal probability I_i,X = ∂A_X/∂A_i, the probability that the states of all other components make component i necessary to the function. Then:

**ν_X(t) ≈ Σ_i Aᵢ(t) hᵢ(t) I_i,X(t)**

**AFR_X(t) ≈ integral of ν_X(u) from t to t+1**

The sum is over physical instances, with shared site blocks counted once. For the module bank alone, ν_bank,k = k × h_module × Pr(M = k), where M is the number of available modules. The model assumes minimal repair restores function without resetting calendar-age hazard. Replacing a component as good as new instead calls for a renewal/virtual-age model.

| Boundary | Year 1 AFR | Year 2 AFR |
|---|---|---|
| Specified port | 0.1895 | 0.2657 |
| Full cabinet | 0.8405 | 1.3240 |
| Minimum cabinet | 0.0964 | 0.1143 |
| Full site | 1.6178 | 2.5820 |
| Both cabinets minimum | 0.1311 | 0.1668 |
| Minimum site | 0.0617 | 0.0617 |

The incident frequencies exclude transient failed charging attempts. A constant-rate Poisson assumption would permit AFP = 1 − exp(−AFR), but that is not assumed for the general repairable Weibull hierarchy. Field MTBF = functional operating exposure divided by failure-state entries; calendar AFR uses calendar exposure and is not automatically the reciprocal of operating-time MTBF. For a nonstationary process, report the age window explicitly.

## 6. Capacity degradation and common-cause behavior

Let J_c be the number of local serviceable ports, M_c the number of available modules, and I_c and I_S the cabinet and shared-site up/down indicators. At a requested per-port power P_min, the serviceable port count is:

**N_c = I_c × min[J_c, floor(min(100 M_c, 800)/P_min)]**

**N_site = I_S × (N_A + N_B)**

Power units are kW. Under conditional independence, J_c and M_c are binomial with sizes 8 and 12 and respective local/individual-module success probabilities; convolve the cabinet distributions before applying the shared site state. This estimates the distribution of feasible simultaneous port count at a given power. Real allocation, EV power acceptance and existing loads should be represented in a simulation.

For a pair of individually 200 kW-capable ports (not a joint simultaneous demand), joint survival for same-cabinet ports is S × C_c × B_2 × L_j × L_l; for different cabinets it is S × C_A × C_B × B_2,A × B_2,B × L_j × L_l. For a simultaneous same-cabinet 400 kW demand, replace B_2 by B_4. Use the joint survival to derive failure covariance and compare within-cabinet versus cross-cabinet correlations. Include shared outages, network failures, software releases, thermal conditions and cascading faults as explicit dependencies where observed.

| Fault example | Affected domain | Functional consequence |
|---|---|---|
| Connector P03 | One port | One local port unavailable |
| Cabinet A cooling | P01–P08 | Eight ports unavailable |
| Site controller | P01–P16 | Complete site service loss absent fallback |
| OCPP/WS outage | P01–P16 | Depends on offline authorization / autonomy |
| One module fault | One cabinet | Reduced reserve; 800 kW still feasible |
| Five module faults | One cabinet | 700 kW ceiling; strict full service lost |

## 7. Six-month field validation plan

Maintain three linked datasets: (1) component first-failure/censoring histories; (2) persistent incident onset, restoration and functional-state transitions; (3) valid charging demands and outcomes. Use immutable site, cabinet, port, component, demand and incident identifiers. Record software version, workload, environmental conditions and repair type. A shared outage may produce one site incident, two cabinet and sixteen port interruptions, plus multiple failed demands; avoid double-counting at each boundary.

### 7.1 Component exposure and observations

| Component | Recommended exposure | Example failure indicator |
|---|---|---|
| Connector | Mating cycles, energized hours | Lock or PP/CP fault, resistance increase |
| Cable | Flex cycles, thermal exposure | Continuity / insulation fault |
| Cable cooling | Pump hours, thermal cycles | Loss of flow, leakage |
| Power module | Energized hours, power throughput | Trip, regulation fault |
| Cabinet cooling | Pump/fan hours, heat load | Flow loss, temperature fault |
| Cabinet software / site controller | Uptime, control requests | Watchdog, allocation failure |
| DC bus / switchgear | Switching cycles, energized hours | Contactor or bus fault |
| Dispenser software / HMI | Sessions, interactions, uptime | Deadlock, crash, UI fault |
| Telematics / OCPP / WS | Connected hours, messages | Disconnect, reconnect or message failure |

**Example incident records (synthetic):**

| Incident | Root cause | Scope | Restore time |
|---|---|---|---|
| I-001 | Cabinet A cooling | P01–P08 | 2.4 h |
| I-002 | P03 connector | P03 | 18 h |
| I-003 | Site controller reset | P01–P16 | 4 min |
| I-004 | Module A-M04 | Capacity reserve only | 8 h |
| I-005 | Cabinet B software | P09–P16 | 12 min |
| I-006 | Shared WS loss | Site, if no fallback | 2 min |

Also record component installation date, observation start/end age, exposure units, failure flag (1 = failed, 0 = right-censored), removal and replacement IDs. For example, connector P03 fails at 2,150 mating cycles and connector P02 survives to 3,420 cycles; the latter must be retained as a censored observation. Do not combine cycles and calendar years without an exposure conversion model.

### 7.2 Port demand comparison — one synthetic site

Capture a valid demand independently of OCPP transaction creation; include authorization, HLC, cable check/precharge, energy transfer, unexpected interruption and termination outcomes. Detect attempts at unavailable ports through local telemetry or independent/synthetic monitoring; completed transactions alone underestimate PFD. Track busy-port contention and customer cancellations separately from equipment failure.

| Port | Cabinet | Demands | Failures | Observed PFD | Model PFD |
|---|---|---|---|---|---|
| P01 | A | 1,550 | 18 | 1.161% | 1.384% |
| P02 | A | 1,480 | 15 | 1.014% | 1.384% |
| P03 | A | 1,600 | 20 | 1.250% | 1.384% |
| P04 | A | 1,520 | 17 | 1.118% | 1.384% |
| P05 | A | 1,490 | 18 | 1.208% | 1.384% |
| P06 | A | 1,560 | 20 | 1.282% | 1.384% |
| P07 | A | 1,500 | 16 | 1.067% | 1.384% |
| P08 | A | 1,300 | 23 | 1.769% | 1.384% |
| P09 | B | 1,550 | 20 | 1.290% | 1.384% |
| P10 | B | 1,480 | 22 | 1.486% | 1.384% |
| P11 | B | 1,600 | 24 | 1.500% | 1.384% |
| P12 | B | 1,520 | 18 | 1.184% | 1.384% |
| P13 | B | 1,490 | 21 | 1.409% | 1.384% |
| P14 | B | 1,560 | 25 | 1.603% | 1.384% |
| P15 | B | 1,500 | 26 | 1.733% | 1.384% |
| P16 | B | 1,300 | 29 | 2.231% | 1.384% |

| Scope | Demands | Observed failures | Expected failures | Observed PFD |
|---|---|---|---|---|
| Cabinet A | 12,000 | 147 | 166.09 | 1.225% |
| Cabinet B | 12,000 | 185 | 166.09 | 1.542% |
| Site | 24,000 | 332 | 332.17 | 1.383% |

![Figure 3. Synthetic port demand failure rates versus the model.](reliability_figures/pfd_comparison.png)

The aggregate 332/24,000 = 1.383% closely matches the 1.384% prediction; cabinet B has 1.542% versus cabinet A at 1.225%. The nominal independent-demand Wilson 95% interval for the site is approximately 1.24–1.54%. Use visit/incident/site-clustered confidence intervals for production data, since repeated attempts and shared incidents are dependent. Treat cabinet-level differences as investigation signals, not proof of a defect. The example assumes demands at approximately one year of age; for actual data compute expected failures as Σ_d PFD_d at each demand's age and conditions.

### 7.3 Component first-failure comparison — synthetic fleet of 100 new sites

Six months at a single site will be insufficient to fit most component Weibull shapes. For 100 new sites, use n_i × [1 − R_i(0.5)] as the expected number of original-component first failures. Track replacements separately; this expectation excludes repeat failures.

| Component | Population | Expected | Synthetic observed |
|---|---|---|---|
| Connector | 1,600 | 5.24 | 6 |
| Cable | 1,600 | 0.60 | 1 |
| Cable cooling | 1,600 | 17.79 | 21 |
| Dispenser software | 1,600 | 19.88 | 18 |
| HMI | 1,600 | 15.10 | 14 |
| Power module | 2,400 | 10.37 | 12 |
| Cabinet cooling | 200 | 0.50 | 1 |
| Cabinet software | 200 | 1.99 | 3 |
| DC bus / switchgear | 200 | 0.43 | 0 |
| Telematics | 100 | 1.24 | 2 |
| Site controller | 100 | 1.00 | 1 |
| OCPP / WebSocket | 100 | 0.83 | 1 |
| Total | 11,300 | 74.96 | 80 |

For a fleet with mixed component ages a_i at entry and b_i at exit, use individual conditional probabilities 1 − exp[−H_i(b_i)+H_i(a_i)] instead. Compare observed/expected counts per component, stratified by relevant exposure and version; small counts require wide uncertainty intervals. With fixed shape β, delayed-entry Weibull maximum likelihood estimation gives:

**η̂ = {Σ_i(t_i^β − a_i^β) / D}^(1/β)**

Here D is the number of first failures; t_i is age at failure or censoring. The corresponding log likelihood is Σ_i [δ_i log h(t_i) − H(t_i) + H(a_i)]. If D = 0, report a bound or prior-based estimate, not a finite point estimate from this equation. Initially fix β using prior evidence and estimate η; fit both only when exposure spans sufficient age and failure counts. See NIST references [1–3].

### 7.4 System first-failure versus recurrent incident validation

For the no-restoration comparison, reconstruct a virtual trajectory by retaining each original component's first failure as permanent (without making the physical asset unavailable). The example below shows expected virtual failures for 100 new sites. The recurrent-incident expectation instead integrates ν over the first six months and counts physical transitions into failed service.

| Boundary | Population | Virtual first failures | Recurrent incidents |
|---|---|---|---|
| Specified port | 1600 | 126.38 | 131.64 |
| Full cabinet | 200 | 57.64 | 67.95 |
| Full site | 100 | 47.75 | 64.83 |
| Minimum site | 100 | 3.06 | 3.08 |

Virtual reconstruction is only a reference approximation if repairs or replacements change the exposure or hazards of surviving original components. Track those changes explicitly. As an operational example, four complete-site outage incidents in 50 site-years would yield observed calendar AFR = 0.08/site-year, compared with the modeled first-six-month average 0.0617/site-year (3.08 expected incidents). Do not compare this annualized count directly to the 6.09% first-year no-restoration failure probability.

## 8. Execution, acceptance and next steps

| Month | Work product |
|---|---|
| 1 | Confirm inventory, functional boundaries, failure definitions, priors and data schema; freeze baseline. |
| 2 | Validate telemetry, deduplication, censoring and demand capture. |
| 3 | Compare PFD and component observations by cabinet and port. |
| 4 | Analyze within/cross-cabinet correlation; test fallback and common causes. |
| 5 | Calibrate identifiable Weibull and restoration parameters; build discrete-event repair model. |
| 6 | Compare frozen/calibrated predictions with held-out data; publish uncertainty and model changes. |

Report monthly demand success, persistent incidents per boundary-year, time availability, MTTR, available-port/power distribution, expected versus observed counts and common-cause outage rates. Use confidence intervals and exposure-based prediction intervals; agree acceptance thresholds before observation begins. Preserve the frozen baseline as well as recalibrated forecasts.

A discrete-event Monte Carlo extension should represent component ages, replacement versus minimal repair, restoration distributions, demand arrivals, power allocation, shared outages, software versions and offline fallback. Estimate annual incident counts, first-failure distributions, time spent in capacity states and customer PFD from the same simulated trajectories. Validate repairable and no-restoration models separately.

### Open engineering decisions

- Confirm actual module and cabinet ratings and whether cross-cabinet power transfer exists.
- Confirm cabinet independence, bus/switchgear topology, site controller responsibilities, and the charging behavior during loss of telematics or OCPP/WS.
- Establish whether external utility, CSMS, carrier, payment and vehicle-related failures are in the customer reliability boundary.
- Establish real Weibull parameters, demand failure probabilities and restoration distributions; six months is unlikely to identify long-term wear-out without prior data.

The key architectural implication is that cabinet duplication and module redundancy improve degraded-service capability, but a mandatory shared site function remains a single common failure domain. The study should validate that dependency before drawing investment or maintenance conclusions.

## References

[1] NIST/SEMATECH Engineering Statistics Handbook, Weibull lifetime model: https://www.itl.nist.gov/div898/handbook/apr/section1/apr162.htm

[2] NIST/SEMATECH, Maximum likelihood estimation: https://www.itl.nist.gov/div898/handbook/apr/section4/apr412.htm

[3] NIST/SEMATECH, Weibull maximum likelihood estimation example: https://www.itl.nist.gov/div898/handbook/apr/section4/apr413.htm

[4] NIST/SEMATECH, Reliability data analysis (including repair rate models): https://www.itl.nist.gov/div898/handbook/apr/section4/apr4.htm

**Calculation note:** Baseline figures were independently recomputed from the component table using binomial survival functions, numerical integration of lifetime survival and availability-based pivotal probabilities. Illustrative observations are synthetic. No actual field records were supplied.
