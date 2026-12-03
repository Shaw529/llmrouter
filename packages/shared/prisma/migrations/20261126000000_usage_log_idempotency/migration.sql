-- UsageLog.requestId 幂等化：修复历史并发重复记录，然后加唯一索引。
-- 同一 requestId 只保留最早的一条（按 id 排序），其余删除。
DELETE u FROM `usage_logs` u
JOIN (
  SELECT `requestId`, MIN(`id`) AS `keep_id`
  FROM `usage_logs`
  GROUP BY `requestId`
  HAVING COUNT(*) > 1
) d ON u.`requestId` = d.`requestId` AND u.`id` <> d.`keep_id`;

ALTER TABLE `usage_logs` ADD UNIQUE INDEX `usage_logs_requestId_key`(`requestId`);
ALTER TABLE `usage_logs` ADD INDEX `usage_logs_backendId_createdAt_idx`(`backendId`, `createdAt`);
