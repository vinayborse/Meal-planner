import { query } from '../lib/db.js';
import { getCurrentUser } from '../lib/auth.js';
import { getStarterById } from '../lib/starters.js';
import { getSubRoute, readJsonBody, sendJson } from '../lib/http.js';

function mapPlanRow(row) {
  return {
    id: Number(row.id),
    day: row.plan_day,
    recipeId: Number(row.recipe_id)
  };
}

export default async function handler(req, res) {
  try {
    const method = (req.method || 'GET').toUpperCase();
    const route = getSubRoute(req, 'plans');

    if (method === 'OPTIONS') {
      res.statusCode = 204;
      res.end();
      return;
    }

    // GET /api/plans
    if (method === 'GET' && !route) {
      const user = await getCurrentUser(req);
      if (!user) {
        return sendJson(res, 200, []);
      }
      const { rows } = await query(
        'SELECT id, plan_day, recipe_id FROM plan_entries WHERE user_id = $1 ORDER BY id ASC',
        [user.id]
      );
      return sendJson(res, 200, rows.map(mapPlanRow));
    }

    // POST /api/plans
    if (method === 'POST' && !route) {
      const user = await getCurrentUser(req);
      if (!user) {
        return sendJson(res, 401, { message: 'Please sign in to save your weekly meal plan.' });
      }
      const body = await readJsonBody(req);
      const day = String(body.day || '').trim();
      const recipeId = Number(body.recipeId);

      if (!day) {
        return sendJson(res, 400, { message: 'Day of the week is required!' });
      }
      if (!recipeId || Number.isNaN(recipeId)) {
        return sendJson(res, 400, { message: 'Recipe ID is required!' });
      }

      const starter = getStarterById(recipeId);
      if (!starter) {
        const { rows } = await query('SELECT id, user_id FROM recipes WHERE id = $1 LIMIT 1', [recipeId]);
        const custom = rows[0];
        if (!custom) {
          return sendJson(res, 404, { message: `Referenced recipe does not exist with ID: ${recipeId}` });
        }
        if (custom.user_id !== user.id) {
          return sendJson(res, 403, { message: "You cannot schedule another user's private recipe." });
        }
      }

      const { rows: inserted } = await query(
        'INSERT INTO plan_entries (plan_day, recipe_id, user_id) VALUES ($1, $2, $3) RETURNING id, plan_day, recipe_id',
        [day, recipeId, user.id]
      );
      return sendJson(res, 201, mapPlanRow(inserted[0]));
    }

    // DELETE /api/plans/clear
    if (method === 'DELETE' && route === 'clear') {
      const user = await getCurrentUser(req);
      if (!user) {
        return sendJson(res, 401, { message: 'Please sign in to clear your weekly meal plan.' });
      }
      await query('DELETE FROM plan_entries WHERE user_id = $1', [user.id]);
      return sendJson(res, 200, { message: 'Weekly meal schedule cleared successfully.' });
    }

    // DELETE /api/plans/:id
    if (method === 'DELETE' && /^\d+$/.test(route)) {
      const user = await getCurrentUser(req);
      if (!user) {
        return sendJson(res, 401, { message: 'Please sign in to update your weekly meal plan.' });
      }
      const id = Number(route);
      const { rowCount } = await query(
        'DELETE FROM plan_entries WHERE id = $1 AND user_id = $2',
        [id, user.id]
      );
      if (rowCount === 0) {
        return sendJson(res, 404, { message: 'Scheduled meal not found.' });
      }
      return sendJson(res, 200, { deleted: true });
    }

    return sendJson(res, 404, { message: `Unknown plans route: ${route}` });
  } catch (err) {
    console.error('Plans API error:', err);
    return sendJson(res, err?.statusCode || 500, { message: err?.message || 'Internal server error' });
  }
}
