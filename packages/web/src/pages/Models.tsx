import { useCallback, useEffect, useState } from 'react';
import {
  Button,
  Card,
  Form,
  Input,
  InputNumber,
  Modal,
  Space,
  Switch,
  Table,
  message,
} from 'antd';
import { PlusOutlined, ReloadOutlined } from '@ant-design/icons';
import { api, errorMessage } from '../api';
import type { ModelItem } from '../types';

export default function Models() {
  const [data, setData] = useState<ModelItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [editTarget, setEditTarget] = useState<ModelItem>();

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(await api.listModels());
    } catch (e) {
      message.error(errorMessage(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const createModel = async (values: {
    name: string;
    provider?: string;
    pricingInput: number;
    pricingOutput: number;
    pricingRequest?: number;
    contextWindow?: number;
  }) => {
    try {
      await api.createModel(values);
      message.success('模型已创建');
      setCreateOpen(false);
      load();
    } catch (e) {
      message.error(errorMessage(e));
    }
  };

  const toggleModel = async (m: ModelItem) => {
    try {
      await api.patchModel(m.id, { enabled: !m.enabled });
      load();
    } catch (e) {
      message.error(errorMessage(e));
    }
  };

  const removeModel = async (m: ModelItem) => {
    try {
      await api.deleteModel(m.id);
      message.success('模型已下线');
      load();
    } catch (e) {
      message.error(errorMessage(e));
    }
  };

  const editModel = async (values: {
    provider?: string;
    pricingInput: number;
    pricingOutput: number;
    pricingRequest?: number;
    contextWindow?: number;
    enabled: boolean;
  }) => {
    if (!editTarget) return;
    try {
      await api.patchModel(editTarget.id, {
        provider: values.provider || undefined,
        pricingInput: values.pricingInput,
        pricingOutput: values.pricingOutput,
        pricingRequest: values.pricingRequest,
        contextWindow: values.contextWindow,
        enabled: values.enabled,
      });
      message.success('模型已更新');
      setEditTarget(undefined);
      load();
    } catch (e) {
      message.error(errorMessage(e));
    }
  };

  return (
    <Card
      title="模型管理"
      extra={
        <Space>
          <Button icon={<ReloadOutlined />} onClick={load}>
            刷新
          </Button>
          <Button type="primary" icon={<PlusOutlined />} onClick={() => setCreateOpen(true)}>
            新建模型
          </Button>
        </Space>
      }
    >
      <Table<ModelItem>
        rowKey="id"
        loading={loading}
        dataSource={data}
        pagination={false}
        columns={[
          { title: '模型名', dataIndex: 'name' },
          { title: 'Provider', dataIndex: 'provider', render: (v) => v ?? '-' },
          {
            title: '输入单价 (/1K)',
            dataIndex: 'pricingInput',
            render: (v: string) => `$${Number(v || 0).toFixed(6)}`,
          },
          {
            title: '输出单价 (/1K)',
            dataIndex: 'pricingOutput',
            render: (v: string) => `$${Number(v || 0).toFixed(6)}`,
          },
          {
            title: '请求费',
            dataIndex: 'pricingRequest',
            render: (v: string) => `$${Number(v || 0).toFixed(6)}`,
          },
          { title: '上下文', dataIndex: 'contextWindow' },
          {
            title: '启用',
            dataIndex: 'enabled',
            render: (v: boolean, m) => <Switch checked={v} onChange={() => toggleModel(m)} />,
          },
          { title: '创建时间', dataIndex: 'createdAt', render: (v) => new Date(v).toLocaleString() },
          {
            title: '操作',
            key: 'op',
            render: (_, m) => (
              <Space>
                <Button size="small" onClick={() => setEditTarget(m)}>
                  编辑
                </Button>
                <Button size="small" danger disabled={!m.enabled} onClick={() => removeModel(m)}>
                  下线
                </Button>
              </Space>
            ),
          },
        ]}
      />

      <Modal
        title="新建模型"
        open={createOpen}
        onCancel={() => setCreateOpen(false)}
        footer={null}
        destroyOnClose
      >
        <Form layout="vertical" onFinish={createModel} initialValues={{ pricingRequest: 0, contextWindow: 4096 }}>
          <Form.Item name="name" label="模型名" rules={[{ required: true, message: '请输入模型名' }]}>
            <Input placeholder="如 qwen-72b" />
          </Form.Item>
          <Form.Item name="provider" label="Provider">
            <Input placeholder="可选，如 vllm / sglang" />
          </Form.Item>
          <Form.Item
            name="pricingInput"
            label="输入单价 (每 1K tokens, USD)"
            rules={[{ required: true, message: '请输入' }]}
          >
            <InputNumber min={0} step={0.0001} precision={8} style={{ width: '100%' }} />
          </Form.Item>
          <Form.Item
            name="pricingOutput"
            label="输出单价 (每 1K tokens, USD)"
            rules={[{ required: true, message: '请输入' }]}
          >
            <InputNumber min={0} step={0.0001} precision={8} style={{ width: '100%' }} />
          </Form.Item>
          <Form.Item name="pricingRequest" label="单次请求费 (USD)">
            <InputNumber min={0} step={0.000001} precision={8} style={{ width: '100%' }} />
          </Form.Item>
          <Form.Item name="contextWindow" label="上下文窗口">
            <InputNumber min={1} step={1024} style={{ width: '100%' }} />
          </Form.Item>
          <Button type="primary" htmlType="submit" block>
            创建
          </Button>
        </Form>
      </Modal>

      <Modal
        title="编辑模型"
        open={!!editTarget}
        onCancel={() => setEditTarget(undefined)}
        footer={null}
        destroyOnClose
      >
        <Form
          layout="vertical"
          onFinish={editModel}
          initialValues={{
            provider: editTarget?.provider ?? '',
            pricingInput: Number(editTarget?.pricingInput ?? 0),
            pricingOutput: Number(editTarget?.pricingOutput ?? 0),
            pricingRequest: Number(editTarget?.pricingRequest ?? 0),
            contextWindow: editTarget?.contextWindow,
            enabled: editTarget?.enabled,
          }}
        >
          <Form.Item name="provider" label="Provider">
            <Input placeholder="可选，如 vllm / sglang" />
          </Form.Item>
          <Form.Item name="pricingInput" label="输入单价 (每 1K tokens, USD)" rules={[{ required: true, message: '请输入' }]}>
            <InputNumber min={0} step={0.0001} precision={8} style={{ width: '100%' }} />
          </Form.Item>
          <Form.Item name="pricingOutput" label="输出单价 (每 1K tokens, USD)" rules={[{ required: true, message: '请输入' }]}>
            <InputNumber min={0} step={0.0001} precision={8} style={{ width: '100%' }} />
          </Form.Item>
          <Form.Item name="pricingRequest" label="单次请求费 (USD)">
            <InputNumber min={0} step={0.000001} precision={8} style={{ width: '100%' }} />
          </Form.Item>
          <Form.Item name="contextWindow" label="上下文窗口">
            <InputNumber min={1} step={1024} style={{ width: '100%' }} />
          </Form.Item>
          <Form.Item name="enabled" label="启用" valuePropName="checked">
            <Switch />
          </Form.Item>
          <Button type="primary" htmlType="submit" block>
            保存
          </Button>
        </Form>
      </Modal>
    </Card>
  );
}