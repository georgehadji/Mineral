export { createPool, inTransaction, type Pool } from './client.ts';
export {
  describeUnresolved,
  resolveCompany,
  type ResolvedCompany,
  type ResolutionOutcome,
} from './identity-repository.ts';
export {
  ingestDocument,
  ingestXbrlFacts,
  ensureSource,
  type IngestDocumentInput,
  type IngestDocumentResult,
  type IngestXbrlFactsInput,
  type IngestXbrlFactsResult,
} from './ingest-repository.ts';
export { recordReportFigures, type ReportReading } from './statement-repository.ts';
export {
  recordCalculation,
  type RecordCalculationInput,
  type RecordCalculationResult,
} from './calc-repository.ts';
export {
  ensureFactDefinitions,
  upsertFact,
  currentFactVersion,
  type FactDefinitionInput,
  type FactPeriod,
} from './facts.ts';
export {
  callModel,
  type CallModelInput,
  type CallModelResult,
} from './model-repository.ts';
export {
  allowSignInAttempt,
  clearSignInAttempts,
  linkAccount,
  localOperator,
  unlinkAccount,
  userForAccount,
} from './account-repository.ts';
export {
  dailySpendCap,
  reserveSpend,
  settleSpend,
  spentToday,
  SpendCapError,
  DEFAULT_DAILY_SPEND_USD,
  type ReserveOptions,
} from './spend-repository.ts';
export {
  ensureModuleDefinitions,
  freezeSnapshot,
  runResearch,
  ResearchRunError,
  RunRefusedError,
  type FrozenSnapshot,
  type ModuleOutcome,
  type RejectedClaim,
  type RunResearchInput,
  type RunResearchResult,
  type Step,
} from './research-repository.ts';
export {
  retryPipeline,
  runPipeline,
  runStages,
  type PipelineInput,
  type PipelineResult,
  type StageOutcome,
} from './pipeline.ts';
export { LeaseLostError, type FailureReason } from './lease.ts';
export { checkValue, ValueCheckError, type MarketEntry } from './value-check.ts';
export { CalcError, httpCalc, type CalcFn } from './calc-client.ts';
export {
  decide,
  DecisionError,
  type DecideInput,
  type DecideResult,
} from './decision-repository.ts';
export {
  ensureProductionFactDefinitions,
  facilitiesOf,
  latestConcentration,
  operatorsOf,
  producersOf,
  promoteFacilities,
  recordConcentration,
  recordProduction,
  stages,
  supplyChain,
  OntologyError,
  PRODUCTION_FACT_CODES,
  type ConcentrationView,
  type FacilityPromotion,
  type FacilityView,
  type MaterialView,
  type PromoteFacilitiesResult,
  type ProducerView,
  type ProductionFactCode,
  type RecordConcentrationResult,
  type RecordProductionInput,
  type StageView,
  type SupplyChainView,
} from './ontology-repository.ts';
export {
  alertRules,
  driftReport,
  ensureAlertRules,
  monitor,
  MonitoringError,
  type MonitorResult,
} from './monitoring-repository.ts';
export {
  latestRunFor,
  verifyRun,
  VerificationError,
  type VerificationResult,
} from './verification-repository.ts';
export { translateRun, translationsOf, type TranslateResult } from './translation-repository.ts';
export {
  claimDetail,
  companyList,
  companyPage,
  documentPage,
  factSource,
  recentRuns,
  runStatus,
  type AssumptionChange,
  type AssumptionView,
  type ClaimDetail,
  type CompanyPage,
  type CompanyListItem,
  type CompanySummary,
  type DocumentChunkView,
  type DocumentPage,
  type EvidenceCounts,
  type EvidenceView,
  type Listing,
  type NodeChange,
  type RunView,
  type ThesisAnchor,
  type ThesisEdgeView,
  type ThesisNodeView,
  type ThesisView,
  type ValuationInputView,
  type ValuationOutputView,
  type ValuationView,
  type ValueCheckView,
  type WhatChanged,
} from './read-repository.ts';
export {
  companyOverview,
  type BalanceView,
  type CompanyOverview,
  type FigureCode,
  type FigureView,
  type FindingView,
  type FiscalYearView,
} from './overview-repository.ts';
