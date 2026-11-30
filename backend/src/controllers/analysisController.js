import { buildJsonReport, buildMarkdownReport } from '../services/reportService.js';
import {
  validateDemoStart, validateFindingFilters, validateId, validateListFilters, validatePublish,
  validateReportFormat, validateReviewFinding, validateStartAnalysis,
} from '../validators/analysisValidators.js';
import { listDemoFixtures } from '../demo/index.js';

// Who is asking. In multi-user mode this is the signed-in user, and every service call is limited to their data.
export const actorOf = (req) => ({ userId: req.user?.id ?? null, login: req.user?.login ?? null });

export function createAnalysisController({ analysisService, publish }) {
  return {
    async start(req, res) {
      const input = validateStartAnalysis(req.body);
      const result = await analysisService.startLive(input, actorOf(req));
      res.status(202).json({ data: { ...result, links: { self: `/api/analyses/${result.analysisId}` } } });
    },

    async startDemo(req, res) {
      const { fixtureId } = validateDemoStart(req.body);
      const result = await analysisService.startDemo({ fixtureId }, actorOf(req));
      res.status(202).json({ data: { ...result, mode: 'demo', links: { self: `/api/analyses/${result.analysisId}` } } });
    },

    demoFixtures(_req, res) {
      res.json({ data: listDemoFixtures() });
    },

    async list(req, res) {
      const filters = validateListFilters(req.query);
      const { items, total } = await analysisService.list(filters, actorOf(req));
      res.json({ data: items, meta: { page: filters.page, pageSize: filters.pageSize, total, totalPages: Math.max(1, Math.ceil(total / filters.pageSize)) } });
    },

    async get(req, res) {
      res.json({ data: await analysisService.getAnalysis(validateId(req.params.id), actorOf(req)) });
    },

    async steps(req, res) {
      res.json({ data: await analysisService.getSteps(validateId(req.params.id), actorOf(req)) });
    },

    async findings(req, res) {
      const filters = validateFindingFilters(req.query);
      const data = await analysisService.listFindings(validateId(req.params.id), filters, actorOf(req));
      res.json({ data, meta: { total: data.length } });
    },

    async report(req, res) {
      const id = validateId(req.params.id);
      const format = validateReportFormat(req.query);
      const actor = actorOf(req);
      const analysis = await analysisService.getAnalysis(id, actor);
      const findings = await analysisService.listFindings(id, {}, actor);
      if (format === 'markdown') {
        return res.json({ data: { format, content: buildMarkdownReport({ analysis, findings }) } });
      }
      const { steps, toolExecutions } = await analysisService.getSteps(id, actor);
      return res.json({ data: { format, content: buildJsonReport({ analysis, findings, steps, toolExecutions }) } });
    },

    async publish(req, res) {
      const id = validateId(req.params.id);
      const input = validatePublish(req.body);
      const actor = actorOf(req);
      const row = await analysisService.getRow(id, actor);
      res.json({ data: await publish({ analysis: row, ...input }, actor) });
    },

    async finding(req, res) {
      res.json({ data: await analysisService.getFinding(validateId(req.params.id), actorOf(req)) });
    },

    async reviewFinding(req, res) {
      const input = validateReviewFinding(req.body);
      const actor = actorOf(req);
      res.json({ data: await analysisService.reviewFinding(validateId(req.params.id), input, actor.login || 'dashboard-user', actor) });
    },
  };
}
