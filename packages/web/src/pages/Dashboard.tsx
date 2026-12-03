import { useEffect, useState } from 'react';
import { Card, Col, Row, Statistic, Table, Typography, Spin } from 'antd';
import {
  TeamOutlined,
  KeyOutlined,
  ThunderboltOutlined,
  DollarOutlined,
} from '@ant-design/icons';
import { api, errorMessage } from '../api';
import type { Overview, UsageGroup } from '../types';

export default function Dashboard() {
  const [overview, setOverview] = useState<Overview>();
  const [usage, setUsage] = useState<UsageGroup[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    (async () => {
      try {
        const [ov, ug] = await Promise.all([api.overview(), api.usageGroups()]);
        setOverview(ov);
        setUsage(ug);
      } catch (e) {
        setError(errorMessage(e));
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  if (error) return <Typography.Text type="danger">{error}</Typography.Text>;
  if (!overview) return <Spin />;

  return (
    <>
      <Row gutter={16} style={{ marginBottom: 24 }}>
        <Col span={6}>
          <Card>
            <Statistic title="用户数" value={overview.userCount} prefix={<TeamOutlined />} />
          </Card>
        </Col>
        <Col span={6}>
          <Card>
            <Statistic title="活跃 Key" value={overview.keyCount} prefix={<KeyOutlined />} />
          </Card>
        </Col>
        <Col span={6}>
          <Card>
            <Statistic
              title="今日请求 / Token"
              value={overview.todayRequests}
              suffix={overview.todayRequests ? `/ ${overview.todayTokens.toLocaleString()}` : ''}
              prefix={<ThunderboltOutlined />}
            />
          </Card>
        </Col>
        <Col span={6}>
          <Card>
            <Statistic
              title="历史累计消费 (USD)"
              value={overview.totalRevenue}
              precision={4}
              prefix={<DollarOutlined />}
            />
          </Card>
        </Col>
      </Row>

      <Card
        title="请求汇总 / 模型"
        loading={loading}
        extra={<Typography.Text type="secondary">全部时间</Typography.Text>}
      >
        <Table<UsageGroup>
          rowKey={(r) => r.modelId ?? '-'}
          dataSource={usage}
          pagination={false}
          columns={[
            { title: '模型', dataIndex: 'modelName', render: (v) => v ?? '-' },
            { title: '请求数', dataIndex: 'requests' },
            {
              title: '输入 Token',
              dataIndex: 'promptTokens',
              render: (v: number) => v.toLocaleString(),
            },
            {
              title: '输出 Token',
              dataIndex: 'completionTokens',
              render: (v: number) => v.toLocaleString(),
            },
            {
              title: '费用 (USD)',
              dataIndex: 'cost',
              render: (v: string) => Number(v).toFixed(6),
            },
          ]}
        />
      </Card>
    </>
  );
}