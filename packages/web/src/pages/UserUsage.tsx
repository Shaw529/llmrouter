import { useCallback, useEffect, useState } from 'react';
import { Button, Card, Col, Progress, Row, Space, Statistic, Table, Tag, Typography, message } from 'antd';
import { ArrowLeftOutlined, ReloadOutlined } from '@ant-design/icons';
import { useNavigate, useParams } from 'react-router-dom';
import { api, errorMessage } from '../api';
import type { UsageLog, UsageSummary } from '../types';

export default function UserUsage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const [data, setData] = useState<UsageLog[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [summary, setSummary] = useState<UsageSummary>();
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [usage, sum] = await Promise.all([
        api.userUsage(id, { page, pageSize: 20 }),
        api.userUsageSummary(id),
      ]);
      setData(usage.data);
      setTotal(usage.total);
      setSummary(sum);
    } catch (e) {
      message.error(errorMessage(e));
    } finally {
      setLoading(false);
    }
  }, [id, page]);

  useEffect(() => {
    load();
  }, [load]);

  const used = summary ? Math.max(0, summary.rechargeTotal - Number(summary.user.balance)) : 0;
  const percent =
    summary && summary.rechargeTotal > 0
      ? Math.min(100, Math.round((used / summary.rechargeTotal) * 100))
      : 0;

  return (
    <>
      <Card
        title={
          <Space>
            <Button icon={<ArrowLeftOutlined />} onClick={() => navigate('/users')}>
              返回
            </Button>
            <Typography.Text strong>
              用户用量
              {summary?.user.name ? ` - ${summary.user.name}` : ''}
              {summary?.user.username ? ` (${summary.user.username})` : ''}
            </Typography.Text>
          </Space>
        }
        extra={
          <Button icon={<ReloadOutlined />} onClick={load}>
            刷新
          </Button>
        }
        style={{ marginBottom: 16 }}
      >
        <Row gutter={16}>
          <Col span={6}>
            <Card size="small">
              <Statistic title="当前余额 (USD)" value={Number(summary?.user.balance ?? 0)} precision={6} />
            </Card>
          </Col>
          <Col span={6}>
            <Card size="small">
              <Statistic title="累计充值 (USD)" value={summary?.rechargeTotal ?? 0} precision={6} />
            </Card>
          </Col>
          <Col span={6}>
            <Card size="small">
              <Statistic title="累计消耗 (USD)" value={used} precision={6} />
            </Card>
          </Col>
          <Col span={6}>
            <Card size="small">
              <Statistic title="累计请求" value={summary?.total.requests ?? 0} />
            </Card>
          </Col>
        </Row>

        <div style={{ marginTop: 16 }}>
          <Typography.Text type="secondary">额度使用进度</Typography.Text>
          <Progress percent={percent} status={percent >= 90 ? 'exception' : 'normal'} />
          <Typography.Text type="secondary">
            本月：{summary?.month.requests ?? 0} 次请求 /{' '}
            {(
              (summary?.month.promptTokens ?? 0) + (summary?.month.completionTokens ?? 0)
            ).toLocaleString()}{' '}
            Tokens / ${(summary?.month.cost ?? 0).toFixed(6)}
          </Typography.Text>
        </div>
      </Card>

      <Card title="请求明细">
        <Table<UsageLog>
          rowKey="id"
          loading={loading}
          dataSource={data}
          pagination={{ current: page, pageSize: 20, total, onChange: setPage, showSizeChanger: false }}
          columns={[
            {
              title: '时间',
              dataIndex: 'createdAt',
              render: (v) => new Date(v).toLocaleString(),
            },
            { title: '模型', dataIndex: 'model', render: (v) => v ?? '-' },
            { title: '输入 Tokens', dataIndex: 'promptTokens' },
            { title: '输出 Tokens', dataIndex: 'completionTokens' },
            { title: '总 Tokens', dataIndex: 'totalTokens' },
            { title: '延迟 (ms)', dataIndex: 'latencyMs' },
            { title: 'HTTP', dataIndex: 'statusCode' },
            {
              title: '状态',
              dataIndex: 'status',
              render: (v: string) => (
                <Tag color={v === 'SUCCESS' ? 'success' : v === 'ERROR' ? 'error' : 'warning'}>
                  {v}
                </Tag>
              ),
            },
            {
              title: '费用',
              dataIndex: 'cost',
              render: (v: string) => `$${Number(v).toFixed(6)}`,
            },
          ]}
        />
      </Card>
    </>
  );
}
