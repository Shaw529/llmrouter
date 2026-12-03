import { useCallback, useEffect, useState } from 'react';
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
  message,
  Popconfirm,
} from 'antd';
import { PlusOutlined, ReloadOutlined } from '@ant-design/icons';
import { api, errorMessage } from '../api';
import type { BackendItem, ModelItem } from '../types';

const PROTOCOLS = [
  { value: 'openai', label: 'OpenAI' },
  { value: 'anthropic', label: 'Anthropic' },
  { value: 'native', label: 'Native 透传' },
  { value: 'grpc', label: 'gRPC' },
];

export default function Backends() {
  const [data, setData] = useState<BackendItem[]>([]);
  const [models, setModels] = useState<ModelItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [bs, ms] = await Promise.all([api.listBackends(), api.listModels()]);
      setData(bs);
      setModels(ms);
    } catch (e) {
      message.error(errorMessage(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const createBackend = async (values: {
    modelId: string;
    name: string;
    url: string;
    protocol: 'openai' | 'anthropic' | 'native' | 'grpc';
    priority?: number;
    weight?: number;
    maxConcurrency?: number;
  }) => {
    try {
      await api.createBackend(values);
      message.success('后端已创建');
      setCreateOpen(false);
      load();
    } catch (e) {
      message.error(errorMessage(e));
    }
  };

  const setStatus = async (b: BackendItem, status: 'ONLINE' | 'OFFLINE' | 'DEGRADED') => {
    try {
      await api.patchBackend(b.id, { status });
      message.success('状态已更新');
      load();
    } catch (e) {
      message.error(errorMessage(e));
    }
  };

  const remove = async (b: BackendItem) => {
    try {
      await api.deleteBackend(b.id);
      message.success('后端已删除');
      load();
    } catch (e) {
      message.error(errorMessage(e));
    }
  };

  return (
    <Card
      title="后端集群"
      extra={
        <Space>
          <Button icon={<ReloadOutlined />} onClick={load}>
            刷新
          </Button>
          <Button type="primary" icon={<PlusOutlined />} onClick={() => setCreateOpen(true)}>
            添加后端
          </Button>
        </Space>
      }
    >
      <Table<BackendItem>
        rowKey="id"
        loading={loading}
        dataSource={data}
        pagination={false}
        columns={[
          { title: '名称', dataIndex: 'name' },
          { title: '模型', dataIndex: 'modelName' },
          {
            title: 'URL',
            dataIndex: 'url',
            render: (v: string) => <Tag>{v}</Tag>,
          },
          {
            title: '协议',
            dataIndex: 'protocol',
            render: (v: string) => <Tag color="blue">{v}</Tag>,
          },
          { title: '优先级', dataIndex: 'priority' },
          { title: '权重', dataIndex: 'weight' },
          { title: '最大并发', dataIndex: 'maxConcurrency' },
          {
            title: '状态',
            dataIndex: 'status',
            render: (v: string) => (
              <Tag color={v === 'ONLINE' ? 'success' : v === 'DEGRADED' ? 'warning' : 'error'}>{v}</Tag>
            ),
          },
          {
            title: '操作',
            key: 'op',
            render: (_, b) => (
              <Space>
                {b.status === 'ONLINE' ? (
                  <Button size="small" onClick={() => setStatus(b, 'OFFLINE')}>
                    下线
                  </Button>
                ) : (
                  <Button size="small" type="primary" onClick={() => setStatus(b, 'ONLINE')}>
                    上线
                  </Button>
                )}
                <Popconfirm title="确认删除该后端？" onConfirm={() => remove(b)}>
                  <Button size="small" danger>
                    删除
                  </Button>
                </Popconfirm>
              </Space>
            ),
          },
        ]}
      />

      <Modal
        title="添加后端"
        open={createOpen}
        onCancel={() => setCreateOpen(false)}
        footer={null}
        destroyOnClose
      >
        <Form layout="vertical" onFinish={createBackend} initialValues={{ protocol: 'openai', priority: 0, weight: 1, maxConcurrency: 10 }}>
          <Form.Item name="modelId" label="所属模型" rules={[{ required: true, message: '请选择模型' }]}>
            <Select
              showSearch
              optionFilterProp="label"
              options={models.map((m) => ({ value: m.id, label: m.name }))}
            />
          </Form.Item>
          <Form.Item name="name" label="名称" rules={[{ required: true, message: '请输入名称' }]}>
            <Input placeholder="如 vllm-01" />
          </Form.Item>
          <Form.Item
            name="url"
            label="URL"
            rules={[{ required: true, message: '请输入 URL' }]}
          >
            <Input placeholder="http://127.0.0.1:9999" />
          </Form.Item>
          <Form.Item name="protocol" label="协议">
            <Select options={PROTOCOLS} />
          </Form.Item>
          <Form.Item name="priority" label="优先级">
            <InputNumber min={0} style={{ width: '100%' }} />
          </Form.Item>
          <Form.Item name="weight" label="权重">
            <InputNumber min={1} style={{ width: '100%' }} />
          </Form.Item>
          <Form.Item name="maxConcurrency" label="最大并发">
            <InputNumber min={1} style={{ width: '100%' }} />
          </Form.Item>
          <Button type="primary" htmlType="submit" block>
            创建
          </Button>
        </Form>
      </Modal>
    </Card>
  );
}