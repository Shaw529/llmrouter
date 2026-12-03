import { useCallback, useEffect, useState } from 'react';

function toLocalInput(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}
import {
  Button,
  Card,
  Form,
  Input,
  InputNumber,
  Modal,
  Select,
  Space,
  Table,
  Tag,
  Typography,
  message,
} from 'antd';
import { CopyOutlined, PlusOutlined, ReloadOutlined, WarningOutlined } from '@ant-design/icons';
import { api, errorMessage } from '../api';
import type { ApiKeyItem, CreatedKey, ModelItem, User } from '../types';

const RATE_LIMIT_KEYS = ['qps', 'rpm', 'tpm', 'concurrency'] as const;

export default function Keys() {
  const [data, setData] = useState<ApiKeyItem[]>([]);
  const [users, setUsers] = useState<User[]>([]);
  const [models, setModels] = useState<ModelItem[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [created, setCreated] = useState<CreatedKey>();
  const [editTarget, setEditTarget] = useState<ApiKeyItem>();
  const [busyId, setBusyId] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [keys, us, ms] = await Promise.all([
        api.listKeys({ page, pageSize: 20 }),
        api.listUsers({ page: 1, pageSize: 100 }),
        api.listModels(),
      ]);
      setData(keys.data);
      setTotal(keys.total);
      setUsers(us.data);
      setModels(ms);
    } catch (e) {
      message.error(errorMessage(e));
    } finally {
      setLoading(false);
    }
  }, [page]);

  useEffect(() => {
    load();
  }, [load]);

  const createKey = async (values: {
    userId: string;
    name: string;
    modelScope?: string[];
    qps?: number;
    rpm?: number;
    tpm?: number;
    concurrency?: number;
    expiresAt?: string;
  }) => {
    try {
      const rateLimit =
        values.qps || values.rpm || values.tpm || values.concurrency
          ? {
              qps: values.qps,
              rpm: values.rpm,
              tpm: values.tpm,
              concurrency: values.concurrency,
            }
          : undefined;
      const body: Parameters<typeof api.createKey>[0] = {
        userId: values.userId,
        name: values.name,
      };
      if (rateLimit) body.rateLimit = rateLimit;
      if (values.modelScope?.length) body.modelScope = values.modelScope;
      if (values.expiresAt) body.expiresAt = new Date(values.expiresAt).toISOString();
      const res = await api.createKey(body);
      setCreateOpen(false);
      setCreated(res);
      load();
    } catch (e) {
      message.error(errorMessage(e));
    }
  };

  const revokeKey = async (k: ApiKeyItem) => {
    setBusyId(k.id);
    try {
      await api.revokeKey(k.id);
      message.success('Key 已吊销');
      load();
    } catch (e) {
      message.error(errorMessage(e));
    } finally {
      setBusyId('');
    }
  };

  const editKey = async (values: {
    name: string;
    modelScope?: string[];
    rateLimit?: { qps?: number; rpm?: number; tpm?: number; concurrency?: number };
    expiresAt?: string;
  }) => {
    if (!editTarget) return;
    try {
      const body: Parameters<typeof api.patchKey>[1] = { name: values.name };
      body.modelScope = values.modelScope?.length ? values.modelScope : null;
      const rl = values.rateLimit;
      body.rateLimit =
        rl && (rl.qps || rl.rpm || rl.tpm || rl.concurrency)
          ? { qps: rl.qps, rpm: rl.rpm, tpm: rl.tpm, concurrency: rl.concurrency }
          : null;
      body.expiresAt = values.expiresAt ? new Date(values.expiresAt).toISOString() : null;
      await api.patchKey(editTarget.id, body);
      message.success('Key 已更新');
      setEditTarget(undefined);
      load();
    } catch (e) {
      message.error(errorMessage(e));
    }
  };

  return (
    <Card
      title="API Key 管理"
      extra={
        <Space>
          <Button icon={<ReloadOutlined />} onClick={load}>
            刷新
          </Button>
          <Button type="primary" icon={<PlusOutlined />} onClick={() => setCreateOpen(true)}>
            创建 Key
          </Button>
        </Space>
      }
    >
      <Table<ApiKeyItem>
        rowKey="id"
        loading={loading}
        dataSource={data}
        pagination={{ current: page, pageSize: 20, total, onChange: setPage, showSizeChanger: false }}
        columns={[
          { title: '名称', dataIndex: 'name' },
          { title: '用户', dataIndex: 'userName' },
          {
            title: '前缀',
            dataIndex: 'keyPrefix',
            render: (v: string) => (
              <Typography.Text code copyable>
                {v}...
              </Typography.Text>
            ),
          },
          {
            title: '状态',
            dataIndex: 'status',
            render: (v: string) => (
              <Tag color={v === 'ACTIVE' ? 'success' : v === 'REVOKED' ? 'error' : 'default'}>
                {v}
              </Tag>
            ),
          },
          {
            title: '限流',
            dataIndex: 'rateLimit',
            render: (v: Record<string, unknown> | null) => {
              if (!v) return '-';
              return RATE_LIMIT_KEYS.filter((k) => v[k]).map((k) => `${k}=${v[k]}`).join(' ');
            },
          },
          {
            title: '模型范围',
            dataIndex: 'modelScope',
            render: (v: string[] | null) =>
              v?.length ? v.map((m) => <Tag key={m}>{m}</Tag>) : <Tag>全部</Tag>,
          },
          {
            title: '过期时间',
            dataIndex: 'expiresAt',
            render: (v: string | null) => (v ? new Date(v).toLocaleString() : '-'),
          },
          {
            title: '创建时间',
            dataIndex: 'createdAt',
            render: (v) => new Date(v).toLocaleString(),
          },
          {
            title: '操作',
            key: 'op',
            render: (_, k) => (
              <Space>
                <Button size="small" onClick={() => setEditTarget(k)}>
                  编辑
                </Button>
                {k.status === 'ACTIVE' ? (
                  <Button size="small" danger onClick={() => revokeKey(k)} loading={busyId === k.id}>
                    吊销
                  </Button>
                ) : (
                  <Typography.Text type="secondary">已吊销</Typography.Text>
                )}
              </Space>
            ),
          },
        ]}
      />

      <Modal
        title="创建 API Key"
        open={createOpen}
        onCancel={() => setCreateOpen(false)}
        footer={null}
        destroyOnClose
      >
        <Form layout="vertical" onFinish={createKey}>
          <Form.Item name="userId" label="所属用户" rules={[{ required: true, message: '请选择用户' }]}>
            <Select
              showSearch
              optionFilterProp="label"
              options={users.map((u) => ({ value: u.id, label: `${u.name} (${u.email ?? u.id})` }))}
            />
          </Form.Item>
          <Form.Item name="name" label="名称" rules={[{ required: true, message: '请输入名称' }]}>
            <Input placeholder="例如：生产环境" />
          </Form.Item>
          <Form.Item name="modelScope" label="模型范围（留空为全部）">
            <Select
              mode="multiple"
              showSearch
              allowClear
              optionFilterProp="label"
              placeholder="选择允许调用的模型（留空为全部）"
              notFoundContent="暂无模型，请先在「模型管理」创建"
              options={models.map((m) => ({ value: m.name, label: m.name }))}
            />
          </Form.Item>
          <Form.Item label="限流配置（可留空）">
            <Space wrap>
              <Form.Item name="qps" noStyle>
                <InputNumber placeholder="QPS" min={1} style={{ width: 110 }} />
              </Form.Item>
              <Form.Item name="rpm" noStyle>
                <InputNumber placeholder="RPM" min={1} style={{ width: 110 }} />
              </Form.Item>
              <Form.Item name="tpm" noStyle>
                <InputNumber placeholder="TPM" min={1} style={{ width: 110 }} />
              </Form.Item>
              <Form.Item name="concurrency" noStyle>
                <InputNumber placeholder="并发" min={1} style={{ width: 110 }} />
              </Form.Item>
            </Space>
          </Form.Item>
          <Form.Item name="expiresAt" label="过期时间">
            <Input type="datetime-local" />
          </Form.Item>
          <Button type="primary" htmlType="submit" block>
            创建
          </Button>
        </Form>
      </Modal>

      <Modal
        title="编辑 API Key"
        open={!!editTarget}
        onCancel={() => setEditTarget(undefined)}
        footer={null}
        destroyOnClose
      >
        <Form
          layout="vertical"
          onFinish={editKey}
          initialValues={{
            name: editTarget?.name,
            modelScope: editTarget?.modelScope ?? [],
            rateLimit: editTarget?.rateLimit ?? {},
            expiresAt: toLocalInput(editTarget?.expiresAt),
          }}
        >
          <Form.Item name="name" label="名称" rules={[{ required: true, message: '请输入名称' }]}>
            <Input />
          </Form.Item>
          <Form.Item name="modelScope" label="模型范围（留空为全部）">
            <Select
              mode="multiple"
              showSearch
              allowClear
              optionFilterProp="label"
              placeholder="选择允许调用的模型（留空为全部）"
              options={models.map((m) => ({ value: m.name, label: m.name }))}
            />
          </Form.Item>
          <Form.Item label="限流配置（可留空）">
            <Space wrap>
              <Form.Item name={['rateLimit', 'qps']} noStyle>
                <InputNumber placeholder="QPS" min={1} style={{ width: 110 }} />
              </Form.Item>
              <Form.Item name={['rateLimit', 'rpm']} noStyle>
                <InputNumber placeholder="RPM" min={1} style={{ width: 110 }} />
              </Form.Item>
              <Form.Item name={['rateLimit', 'tpm']} noStyle>
                <InputNumber placeholder="TPM" min={1} style={{ width: 110 }} />
              </Form.Item>
              <Form.Item name={['rateLimit', 'concurrency']} noStyle>
                <InputNumber placeholder="并发" min={1} style={{ width: 110 }} />
              </Form.Item>
            </Space>
          </Form.Item>
          <Form.Item name="expiresAt" label="过期时间">
            <Input type="datetime-local" />
          </Form.Item>
          <Button type="primary" htmlType="submit" block>
            保存
          </Button>
        </Form>
      </Modal>

      <Modal
        title="Key 创建成功"
        open={!!created}
        onCancel={() => setCreated(undefined)}
        footer={
          <Button type="primary" onClick={() => setCreated(undefined)}>
            我已保存
          </Button>
        }
        destroyOnClose
      >
        <Typography.Paragraph type="warning">
          <WarningOutlined /> 密钥仅显示这一次，请立即保存。
        </Typography.Paragraph>
        <Input.Group compact>
          <Input value={created?.key} readOnly style={{ width: 'calc(100% - 40px)' }} />
          <Button
            icon={<CopyOutlined />}
            onClick={() => {
              navigator.clipboard.writeText(created?.key ?? '');
              message.success('已复制');
            }}
          />
        </Input.Group>
      </Modal>
    </Card>
  );
}