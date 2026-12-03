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
} from 'antd';
import { PlusOutlined, ReloadOutlined } from '@ant-design/icons';
import { useNavigate } from 'react-router-dom';
import { api, errorMessage } from '../api';
import type { User } from '../types';

export default function Users() {
  const [data, setData] = useState<User[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [q, setQ] = useState('');
  const [loading, setLoading] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [rechargeTarget, setRechargeTarget] = useState<User>();
  const [editTarget, setEditTarget] = useState<User>();
  const [busyId, setBusyId] = useState('');
  const navigate = useNavigate();

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.listUsers({ page, pageSize: 20, q: q || undefined });
      setData(res.data);
      setTotal(res.total);
    } catch (e) {
      message.error(errorMessage(e));
    } finally {
      setLoading(false);
    }
  }, [page, q]);

  useEffect(() => {
    load();
  }, [load]);

  const createUser = async (values: { name: string; username: string; password: string; email?: string; role: 'user' | 'admin' }) => {
    try {
      await api.createUser(values);
      message.success('用户已创建');
      setCreateOpen(false);
      load();
    } catch (e) {
      message.error(errorMessage(e));
    }
  };

  const toggleUser = async (u: User) => {
    setBusyId(u.id);
    try {
      await api.patchUser(u.id, { status: u.status === 'ACTIVE' ? 'DISABLED' : 'ACTIVE' });
      message.success('状态已更新');
      load();
    } catch (e) {
      message.error(errorMessage(e));
    } finally {
      setBusyId('');
    }
  };

  const editUser = async (values: { name: string; username: string; password?: string; email?: string; role: 'user' | 'admin' }) => {
    if (!editTarget) return;
    try {
      const body: {
        name?: string;
        username?: string;
        password?: string;
        email?: string;
        role?: 'user' | 'admin';
      } = { name: values.name, username: values.username, role: values.role };
      if (values.email) body.email = values.email;
      if (values.password) body.password = values.password;
      await api.patchUser(editTarget.id, body);
      message.success('用户信息已更新');
      setEditTarget(undefined);
      load();
    } catch (e) {
      message.error(errorMessage(e));
    }
  };

  const doRecharge = async (values: { amount: number; note?: string }) => {
    if (!rechargeTarget) return;
    try {
      const res = await api.recharge(rechargeTarget.id, values);
      message.success(`充值成功，当前余额 ${res.balanceAfter}`);
      setRechargeTarget(undefined);
      load();
    } catch (e) {
      message.error(errorMessage(e));
    }
  };

  return (
    <Card
      title="用户管理"
      extra={
        <Space>
          <Input.Search
            placeholder="搜索姓名 / 邮箱"
            allowClear
            onSearch={(v) => {
              setPage(1);
              setQ(v);
            }}
            style={{ width: 240 }}
          />
          <Button icon={<ReloadOutlined />} onClick={load}>
            刷新
          </Button>
          <Button type="primary" icon={<PlusOutlined />} onClick={() => setCreateOpen(true)}>
            新建用户
          </Button>
        </Space>
      }
    >
      <Table<User>
        rowKey="id"
        loading={loading}
        dataSource={data}
        pagination={{ current: page, pageSize: 20, total, onChange: setPage, showSizeChanger: false }}
        columns={[
          { title: '姓名', dataIndex: 'name' },
          { title: '用户名', dataIndex: 'username', render: (v) => v ?? '-' },
          { title: '邮箱', dataIndex: 'email', render: (v) => v ?? '-' },
          {
            title: '角色',
            dataIndex: 'role',
            render: (v: string) => <Tag color={v === 'admin' ? 'gold' : 'default'}>{v}</Tag>,
          },
          {
            title: '状态',
            dataIndex: 'status',
            render: (v: string) => (
              <Tag color={v === 'ACTIVE' ? 'success' : 'error'}>{v}</Tag>
            ),
          },
          {
            title: '余额',
            dataIndex: 'balance',
            render: (v: string) => `$${Number(v).toFixed(6)}`,
          },
          { title: '创建时间', dataIndex: 'createdAt', render: (v) => new Date(v).toLocaleString() },
          {
            title: '操作',
            key: 'op',
            render: (_, u) => (
              <Space>
                <Button size="small" onClick={() => setRechargeTarget(u)}>
                  充值
                </Button>
                <Button size="small" onClick={() => setEditTarget(u)}>
                  编辑
                </Button>
                <Button size="small" onClick={() => toggleUser(u)} loading={busyId === u.id}>
                  {u.status === 'ACTIVE' ? '禁用' : '启用'}
                </Button>
                <Button size="small" onClick={() => navigate(`/users/${u.id}/usage`)}>
                  用量
                </Button>
              </Space>
            ),
          },
        ]}
      />

      <Modal
        title="新建用户"
        open={createOpen}
        onCancel={() => setCreateOpen(false)}
        footer={null}
        destroyOnClose
      >
        <Form layout="vertical" onFinish={createUser} initialValues={{ role: 'user' }}>
          <Form.Item name="name" label="姓名" rules={[{ required: true, message: '请输入姓名' }]}>
            <Input />
          </Form.Item>
          <Form.Item
            name="username"
            label="登录用户名"
            rules={[
              { required: true, message: '请输入登录用户名' },
              { pattern: /^[a-zA-Z0-9_.-]+$/, message: '仅支持字母/数字/_.-' },
              { min: 3, message: '至少 3 位' },
            ]}
          >
            <Input placeholder="用于登录，字母/数字/_.-" autoComplete="off" />
          </Form.Item>
          <Form.Item
            name="password"
            label="登录密码"
            rules={[
              { required: true, message: '请输入登录密码' },
              { min: 6, message: '至少 6 位' },
            ]}
          >
            <Input.Password placeholder="至少 6 位" autoComplete="new-password" />
          </Form.Item>
          <Form.Item name="email" label="邮箱" rules={[{ type: 'email', message: '邮箱格式不正确' }]}>
            <Input />
          </Form.Item>
          <Form.Item name="role" label="角色">
            <Select
              options={[
                { value: 'user', label: '普通用户' },
                { value: 'admin', label: '管理员' },
              ]}
            />
          </Form.Item>
          <Button type="primary" htmlType="submit" block>
            创建
          </Button>
        </Form>
      </Modal>

      <Modal
        title={`充值 - ${rechargeTarget?.name ?? ''}`}
        open={!!rechargeTarget}
        onCancel={() => setRechargeTarget(undefined)}
        footer={null}
        destroyOnClose
      >
        <Form layout="vertical" onFinish={doRecharge} initialValues={{ amount: 1 }}>
          <Form.Item
            name="amount"
            label="金额 (USD)"
            rules={[{ required: true, message: '请输入金额' }]}
          >
            <InputNumber min={0.000001} step={0.1} precision={6} style={{ width: '100%' }} />
          </Form.Item>
          <Form.Item name="note" label="备注">
            <Input placeholder="可选" />
          </Form.Item>
          <Button type="primary" htmlType="submit" block>
            确认充值
          </Button>
        </Form>
      </Modal>

      <Modal
        title="编辑用户"
        open={!!editTarget}
        onCancel={() => setEditTarget(undefined)}
        footer={null}
        destroyOnClose
      >
        <Form
          layout="vertical"
          onFinish={editUser}
          initialValues={{
            name: editTarget?.name,
            username: editTarget?.username ?? '',
            email: editTarget?.email ?? '',
            role: editTarget?.role,
          }}
        >
          <Form.Item name="name" label="姓名" rules={[{ required: true, message: '请输入姓名' }]}>
            <Input />
          </Form.Item>
          <Form.Item
            name="username"
            label="登录用户名"
            rules={[
              { required: true, message: '请输入登录用户名' },
              { pattern: /^[a-zA-Z0-9_.-]+$/, message: '仅支持字母/数字/_.-' },
              { min: 3, message: '至少 3 位' },
            ]}
          >
            <Input autoComplete="off" />
          </Form.Item>
          <Form.Item name="password" label="重置密码" rules={[{ min: 6, message: '至少 6 位' }]}>
            <Input.Password placeholder="留空则不修改" autoComplete="new-password" />
          </Form.Item>
          <Form.Item name="email" label="邮箱" rules={[{ type: 'email', message: '邮箱格式不正确' }]}>
            <Input placeholder="可选" />
          </Form.Item>
          <Form.Item name="role" label="角色">
            <Select
              options={[
                { value: 'user', label: '普通用户' },
                { value: 'admin', label: '管理员' },
              ]}
            />
          </Form.Item>
          <Button type="primary" htmlType="submit" block>
            保存
          </Button>
        </Form>
      </Modal>
    </Card>
  );
}