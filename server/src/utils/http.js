'use strict';

function ok(res, data, extra = {}) {
  return res.json({ ok: true, data, ...extra });
}

function created(res, data, extra = {}) {
  return res.status(201).json({ ok: true, data, ...extra });
}

function noContent(res) {
  return res.status(204).end();
}

function paginated(res, items, pagination, extra = {}) {
  const { page, limit, total } = pagination;
  const totalPages = limit > 0 ? Math.ceil(total / limit) : 0;
  return res.json({
    ok: true,
    data: items,
    pagination: {
      page,
      limit,
      total,
      totalPages,
      hasNext: page < totalPages,
      hasPrevious: page > 1,
    },
    ...extra,
  });
}

module.exports = { ok, created, noContent, paginated };
