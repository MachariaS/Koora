import type { LayoutConfig } from './registry';
import { newWidgetId } from './registry';

export interface DashboardTemplate {
  label: string;
  description: string;
  build: () => LayoutConfig;
}

/** Built on the server, because what it shows depends on what the organisation has imported (F5). */
export const JOURNEY_TEMPLATE = 'hire-to-performance';

export const DASHBOARD_TEMPLATES: Record<string, DashboardTemplate> = {
  blank: {
    label: 'Blank',
    description: 'Start from an empty canvas and add widgets yourself.',
    build: () => ({ widgets: [] }),
  },

  'executive-overview': {
    label: 'Executive Overview',
    description: 'High-level snapshot of headcount, hiring, attrition, and trends.',
    build: () => ({
      widgets: [
        { id: newWidgetId(), widgetType: 'kpi-headcount', x: 0, y: 0, w: 3, h: 2, config: {} },
        { id: newWidgetId(), widgetType: 'kpi-hires', x: 3, y: 0, w: 3, h: 2, config: {} },
        { id: newWidgetId(), widgetType: 'kpi-attrition', x: 6, y: 0, w: 3, h: 2, config: {} },
        { id: newWidgetId(), widgetType: 'kpi-time-to-fill', x: 9, y: 0, w: 3, h: 2, config: {} },
        { id: newWidgetId(), widgetType: 'chart-headcount-trend', x: 0, y: 2, w: 12, h: 4, config: {} },
        { id: newWidgetId(), widgetType: 'chart-department-breakdown', x: 0, y: 6, w: 6, h: 4, config: {} },
        { id: newWidgetId(), widgetType: 'chart-hires-vs-attrition', x: 6, y: 6, w: 6, h: 4, config: {} },
      ],
    }),
  },

  'recruitment-funnel': {
    label: 'Recruitment Funnel',
    description: 'Pipeline stages, time to fill, offer acceptance, and open roles.',
    build: () => ({
      widgets: [
        { id: newWidgetId(), widgetType: 'kpi-time-to-fill', x: 0, y: 0, w: 4, h: 2, config: {} },
        { id: newWidgetId(), widgetType: 'kpi-offer-acceptance', x: 4, y: 0, w: 4, h: 2, config: {} },
        { id: newWidgetId(), widgetType: 'kpi-hires', x: 8, y: 0, w: 4, h: 2, config: {} },
        { id: newWidgetId(), widgetType: 'chart-pipeline-funnel', x: 0, y: 2, w: 12, h: 4, config: {} },
        { id: newWidgetId(), widgetType: 'table-open-roles', x: 0, y: 6, w: 12, h: 4, config: {} },
      ],
    }),
  },

  'workforce-analytics': {
    label: 'Workforce Analytics',
    description: 'Headcount, department breakdown, attrition, and recent hires.',
    build: () => ({
      widgets: [
        { id: newWidgetId(), widgetType: 'kpi-headcount', x: 0, y: 0, w: 4, h: 2, config: {} },
        { id: newWidgetId(), widgetType: 'kpi-attrition', x: 4, y: 0, w: 4, h: 2, config: {} },
        { id: newWidgetId(), widgetType: 'kpi-hires', x: 8, y: 0, w: 4, h: 2, config: {} },
        { id: newWidgetId(), widgetType: 'chart-headcount-trend', x: 0, y: 2, w: 12, h: 4, config: {} },
        { id: newWidgetId(), widgetType: 'chart-department-breakdown', x: 0, y: 6, w: 6, h: 4, config: {} },
        { id: newWidgetId(), widgetType: 'chart-hires-vs-attrition', x: 6, y: 6, w: 6, h: 4, config: {} },
        { id: newWidgetId(), widgetType: 'chart-location-breakdown', x: 0, y: 10, w: 6, h: 4, config: {} },
        { id: newWidgetId(), widgetType: 'chart-workforce-mix', x: 6, y: 10, w: 6, h: 4, config: { breakdownBy: 'employmentType' } },
        { id: newWidgetId(), widgetType: 'table-recent-hires', x: 0, y: 14, w: 12, h: 4, config: {} },
      ],
    }),
  },
};
