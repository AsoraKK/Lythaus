//
// AUTO-GENERATED FILE, DO NOT MODIFY!
//

// ignore_for_file: unused_element
import 'package:built_value/built_value.dart';
import 'package:built_value/serializer.dart';

part 'read_my_fellowship200_response_statements_inner.g.dart';

/// ReadMyFellowship200ResponseStatementsInner
///
/// Properties:
/// * [period]
/// * [rank]
/// * [score]
/// * [amountMinor]
/// * [currency]
/// * [version]
/// * [reconciled]
@BuiltValue()
abstract class ReadMyFellowship200ResponseStatementsInner implements Built<ReadMyFellowship200ResponseStatementsInner, ReadMyFellowship200ResponseStatementsInnerBuilder> {
  @BuiltValueField(wireName: r'period')
  String get period;

  @BuiltValueField(wireName: r'rank')
  int get rank;

  @BuiltValueField(wireName: r'score')
  int get score;

  @BuiltValueField(wireName: r'amountMinor')
  int get amountMinor;

  @BuiltValueField(wireName: r'currency')
  String get currency;

  @BuiltValueField(wireName: r'version')
  String get version;

  @BuiltValueField(wireName: r'reconciled')
  bool get reconciled;

  ReadMyFellowship200ResponseStatementsInner._();

  factory ReadMyFellowship200ResponseStatementsInner([void updates(ReadMyFellowship200ResponseStatementsInnerBuilder b)]) = _$ReadMyFellowship200ResponseStatementsInner;

  @BuiltValueHook(initializeBuilder: true)
  static void _defaults(ReadMyFellowship200ResponseStatementsInnerBuilder b) => b;

  @BuiltValueSerializer(custom: true)
  static Serializer<ReadMyFellowship200ResponseStatementsInner> get serializer => _$ReadMyFellowship200ResponseStatementsInnerSerializer();
}

class _$ReadMyFellowship200ResponseStatementsInnerSerializer implements PrimitiveSerializer<ReadMyFellowship200ResponseStatementsInner> {
  @override
  final Iterable<Type> types = const [ReadMyFellowship200ResponseStatementsInner, _$ReadMyFellowship200ResponseStatementsInner];

  @override
  final String wireName = r'ReadMyFellowship200ResponseStatementsInner';

  Iterable<Object?> _serializeProperties(
    Serializers serializers,
    ReadMyFellowship200ResponseStatementsInner object, {
    FullType specifiedType = FullType.unspecified,
  }) sync* {
    yield r'period';
    yield serializers.serialize(
      object.period,
      specifiedType: const FullType(String),
    );
    yield r'rank';
    yield serializers.serialize(
      object.rank,
      specifiedType: const FullType(int),
    );
    yield r'score';
    yield serializers.serialize(
      object.score,
      specifiedType: const FullType(int),
    );
    yield r'amountMinor';
    yield serializers.serialize(
      object.amountMinor,
      specifiedType: const FullType(int),
    );
    yield r'currency';
    yield serializers.serialize(
      object.currency,
      specifiedType: const FullType(String),
    );
    yield r'version';
    yield serializers.serialize(
      object.version,
      specifiedType: const FullType(String),
    );
    yield r'reconciled';
    yield serializers.serialize(
      object.reconciled,
      specifiedType: const FullType(bool),
    );
  }

  @override
  Object serialize(
    Serializers serializers,
    ReadMyFellowship200ResponseStatementsInner object, {
    FullType specifiedType = FullType.unspecified,
  }) {
    return _serializeProperties(serializers, object, specifiedType: specifiedType).toList();
  }

  void _deserializeProperties(
    Serializers serializers,
    Object serialized, {
    FullType specifiedType = FullType.unspecified,
    required List<Object?> serializedList,
    required ReadMyFellowship200ResponseStatementsInnerBuilder result,
    required List<Object?> unhandled,
  }) {
    for (var i = 0; i < serializedList.length; i += 2) {
      final key = serializedList[i] as String;
      final value = serializedList[i + 1];
      switch (key) {
        case r'period':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(String),
          ) as String;
          result.period = valueDes;
          break;
        case r'rank':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(int),
          ) as int;
          result.rank = valueDes;
          break;
        case r'score':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(int),
          ) as int;
          result.score = valueDes;
          break;
        case r'amountMinor':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(int),
          ) as int;
          result.amountMinor = valueDes;
          break;
        case r'currency':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(String),
          ) as String;
          result.currency = valueDes;
          break;
        case r'version':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(String),
          ) as String;
          result.version = valueDes;
          break;
        case r'reconciled':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(bool),
          ) as bool;
          result.reconciled = valueDes;
          break;
        default:
          unhandled.add(key);
          unhandled.add(value);
          break;
      }
    }
  }

  @override
  ReadMyFellowship200ResponseStatementsInner deserialize(
    Serializers serializers,
    Object serialized, {
    FullType specifiedType = FullType.unspecified,
  }) {
    final result = ReadMyFellowship200ResponseStatementsInnerBuilder();
    final serializedList = (serialized as Iterable<Object?>).toList();
    final unhandled = <Object?>[];
    _deserializeProperties(
      serializers,
      serialized,
      specifiedType: specifiedType,
      serializedList: serializedList,
      unhandled: unhandled,
      result: result,
    );
    return result.build();
  }
}
