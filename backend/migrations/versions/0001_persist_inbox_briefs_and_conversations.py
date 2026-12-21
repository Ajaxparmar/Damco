"""persist inbox briefs and conversations

Revision ID: 0001
Revises:
Create Date: 2026-12-21 21:31:45.535905

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

# revision identifiers, used by Alembic.
revision: str = '0001'
down_revision: Union[str, Sequence[str], None] = None
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    op.create_table('ai_conversations',
    sa.Column('session_id', sa.Text(), nullable=False),
    sa.Column('history', postgresql.JSONB(astext_type=sa.Text()), nullable=False),
    sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.PrimaryKeyConstraint('session_id')
    )
    op.create_index(op.f('ix_ai_conversations_updated_at'), 'ai_conversations', ['updated_at'], unique=False)
    op.create_table('daily_briefs',
    sa.Column('id', sa.BigInteger(), sa.Identity(always=False), nullable=False),
    sa.Column('account', sa.Text(), nullable=False),
    sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
    sa.Column('payload', postgresql.JSONB(astext_type=sa.Text()), nullable=False),
    sa.PrimaryKeyConstraint('id')
    )
    op.create_index('ix_daily_briefs_account_time', 'daily_briefs', ['account', 'created_at'], unique=False)
    op.create_index(op.f('ix_daily_briefs_created_at'), 'daily_briefs', ['created_at'], unique=False)
    op.create_table('messages',
    sa.Column('seq', sa.BigInteger(), sa.Identity(always=False), nullable=False),
    sa.Column('account', sa.Text(), nullable=False),
    sa.Column('message_id', sa.Text(), nullable=False),
    sa.Column('sent_at', sa.DateTime(timezone=True), nullable=False),
    sa.Column('payload', postgresql.JSONB(astext_type=sa.Text()), nullable=False),
    sa.PrimaryKeyConstraint('seq'),
    sa.UniqueConstraint('account', 'message_id')
    )
    op.create_index('ix_messages_account_time', 'messages', ['account', 'sent_at'], unique=False)
    op.create_index(op.f('ix_messages_sent_at'), 'messages', ['sent_at'], unique=False)


def downgrade() -> None:
    """Downgrade schema."""
    op.drop_index(op.f('ix_messages_sent_at'), table_name='messages')
    op.drop_index('ix_messages_account_time', table_name='messages')
    op.drop_table('messages')
    op.drop_index(op.f('ix_daily_briefs_created_at'), table_name='daily_briefs')
    op.drop_index('ix_daily_briefs_account_time', table_name='daily_briefs')
    op.drop_table('daily_briefs')
    op.drop_index(op.f('ix_ai_conversations_updated_at'), table_name='ai_conversations')
    op.drop_table('ai_conversations')
